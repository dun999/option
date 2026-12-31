import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { loadEnv, profiles } from "./env";

// Start everything a browser trade needs from one terminal: funded Testnet
// accounts, the web app with its fee relay, the price keeper and the dealers.
// With --built it skips the build, which a container image already has.
const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = process.env.PORT ?? "3147";
const ORIGIN = `http://127.0.0.1:${PORT}`;
const STARTUP_ATTEMPTS = 60;
// Each dealer buys collateral and splits it before its first quote.
const DEALER_ATTEMPTS = 240;

const dealers = profiles();
const DEALER_URLS = dealers
  .map(({ port }) => `http://127.0.0.1:${port}`)
  .join();

const next = "node_modules/next/dist/bin/next";
const children = new Set<ChildProcess>();

function start(...args: string[]) {
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, ORIGIN, DEALER_URLS },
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

async function until(
  ready: () => Promise<boolean>,
  name: string,
  attempts = STARTUP_ATTEMPTS,
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await ready().catch(() => false)) return;
    await wait(500);
  }
  throw Error(`${name} did not start.`);
}

async function run() {
  const built = process.argv.includes("--built");
  console.log(
    `Funding accounts${built ? "" : " and building the app"}. The first start takes about a minute.\n`,
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => stop(0));
  await Promise.all([
    complete("--import", "tsx", "scripts/accounts.ts"),
    ...(built ? [] : [complete(next, "build", "--webpack")]),
  ]);
  loadEnv();
  service("Web app", next, "start", "-H", HOST, "-p", PORT);
  await until(async () => (await fetch(ORIGIN)).ok, "The web app");
  service("Keeper", "--import", "tsx", "scripts/keeper.ts");
  for (const { name } of dealers)
    service(name, "--import", "tsx", "scripts/dealer.ts", name);
  await until(
    async () => {
      const online = await (await fetch(ORIGIN + "/api/dealers")).json();
      return (
        online.length === dealers.length &&
        online.every(({ ready }: { ready: boolean }) => ready)
      );
    },
    "One of the dealers",
    DEALER_ATTEMPTS,
  );
  console.log(`\nOpen ${ORIGIN}/market#trade to trade.\n`);
}

run().catch((error) => {
  console.error(error.message);
  stop(1);
});
