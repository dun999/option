// Stores only public expiry times. Run from the app root alongside the relay.
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, send, read } from "../src/chain";
import { now } from "../src/protocol";
import deployment from "../src/deployment.json";
process.loadEnvFile(".env.local");
const key = Keypair.fromSecret(process.env.SPONSOR_SECRET!);
const dir = "build/expiries/" + deployment.id;
fs.mkdirSync(dir, { recursive: true });
const retries = new Map<number, number>();
async function poll() {
  for (const f of fs.readdirSync(dir)) {
    const expiry = Number(f);
    if (
      !Number.isSafeInteger(expiry) ||
      expiry % 300 ||
      expiry + 45 > now() ||
      (retries.get(expiry) || 0) > now()
    )
      continue;
    const file = dir + "/" + f;
    try {
      const pending = async () =>
        (await read(calls.batch(expiry))).some(
          (v: bigint, i: number) => i !== 15 && v >= 1n << 60n,
        );
      if (await pending()) {
        console.log(
          "Snapshot",
          expiry,
          await send(key, calls.sample(expiry, 0, 25)),
        );
      }
      if (!(await pending())) {
        fs.unlinkSync(file);
        retries.delete(expiry);
      } else retries.set(expiry, Math.min(expiry + 7210, now() + 600));
    } catch {
      console.warn("Retrying snapshot", expiry);
      retries.set(expiry, now() + 60);
    }
  }
}
async function run() {
  do {
    await poll();
    if (process.argv.includes("--once")) break;
    await new Promise((r) => setTimeout(r, 20000));
  } while (true);
}
run();
