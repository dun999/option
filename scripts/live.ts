import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

// Start everything a browser trade needs from one terminal: funded Testnet
// accounts, the web app with its fee relay, the price keeper and the dealer.
const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = process.env.PORT ?? "3147";
const ORIGIN = `http://127.0.0.1:${PORT}`;
const STARTUP_ATTEMPTS = 60;

const next = "node_modules/next/dist/bin/next";
const children = new Set<ChildProcess>();

function start(...args: string[]) {
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, ORIGIN },
  });
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}

function stop(code: number) {
  for (const child of children) child.kill();
  process.exit(code);
}

function complete(...args: string[]) {
  return new Promise<void>((resolve, reject) => {
    start(...args).once("exit", (code) =>
      code === 0 ? resolve() : reject(Error(`${args[0]} stopped early.`)),
    );
  });
}

// One missing process would leave trades that cannot settle. Stop them all.
function service(name: string, ...args: string[]) {
  start(...args).once("exit", () => {
    console.error(`${name} stopped. Shutting down.`);
    stop(1);
  });
}

async function until(ready: () => Promise<boolean>, name: string) {
  for (let attempt = 0; attempt < STARTUP_ATTEMPTS; attempt++) {
    if (await ready().catch(() => false)) return;
    await wait(500);
  }
  throw Error(`${name} did not start.`);
}

async function run() {
  console.log("Funding test accounts and building the app.\n");
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => stop(0));
  await Promise.all([
    complete("scripts/accounts.mjs"),
    complete(next, "build", "--webpack"),
  ]);
  service("Web app", next, "start", "-H", HOST, "-p", PORT);
  await until(async () => (await fetch(ORIGIN)).ok, "The web app");
  service("Keeper", "--import", "tsx", "scripts/keeper.ts");
  service("Dealer", "--import", "tsx", "scripts/dealer.ts");
  await until(async () => {
    const status = await (await fetch(ORIGIN + "/api/dealer")).json();
    return "maxCap" in status;
  }, "The dealer");
  console.log(`\nOpen ${ORIGIN}/market#trade to trade with the dealer.\n`);
}

run().catch((error) => {
  console.error(error.message);
  stop(1);
});
