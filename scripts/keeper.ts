import { setTimeout as wait } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, send, read } from "../src/chain";
import { MARKET_COUNT, now } from "../src/protocol";
import { createKeeper } from "../src/server/snapshots";

async function run() {
  if (!process.env.SPONSOR_SECRET) process.loadEnvFile(".env.local");
  const secret = process.env.SPONSOR_SECRET;
  if (!secret) throw Error("Missing sponsor");
  const key = Keypair.fromSecret(secret);
  const poll = createKeeper({
    now,
    prices: (expiry) => read(calls.batch(expiry)),
    async sample(expiry) {
      const hash = await send(key, calls.sample(expiry, 0, MARKET_COUNT));
      console.log("Snapshot", expiry, hash);
    },
  });
  do {
    await poll();
    if (process.argv.includes("--once")) return;
    await wait(20_000);
  } while (true);
}

run().catch(() => {
  console.error(
    "Keeper stopped. Run npm run accounts and check access to build/expiries.",
  );
  process.exitCode = 1;
});
