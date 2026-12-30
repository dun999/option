import { setTimeout as wait } from "node:timers/promises";
import { now } from "../src/protocol";
import { createKeeper } from "../src/server/snapshots";
import { createRelayClient } from "../src/vault/relay-client";
import { ledger } from "../src/vault/sync";

const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:3147";
const POLL_MS = 20_000;

// Only the web server signs with the sponsor key. Two processes sharing it
// would compete for the same transaction sequence numbers.
const relay = createRelayClient(ORIGIN + "/api/relay");

async function run() {
  const poll = createKeeper({
    now,
    prices: ledger.prices,
    async sample(expiry) {
      console.log("Keeper · Recorded", expiry, await relay("sample", expiry));
    },
  });
  do {
    await poll();
    if (process.argv.includes("--once")) return;
    await wait(POLL_MS);
  } while (true);
}

run().catch(() => {
  console.error(
    "Keeper stopped. Check access to build/expiries, then run it again from the project folder.",
  );
  process.exitCode = 1;
});
