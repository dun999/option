import { setTimeout as wait } from "node:timers/promises";
import { now } from "../src/protocol";
import { createKeeper } from "../src/server/snapshots";
import { ledger } from "../src/vault/ledger";
import { createRelayClient } from "../src/vault/relay-client";

const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:3147";
const POLL_MS = 20_000;
const PRESERVE_MS = 6 * 3_600_000;

// Only the web server signs with the sponsor keys. Two processes sharing one
// would compete for the same transaction sequence numbers.
const relay = createRelayClient(ORIGIN + "/api/relay");

async function preserve() {
  const response = await fetch(ORIGIN + "/api/preserve", { method: "POST" });
  const { extended } = await response.json();
  if (extended) console.log("Keeper · Extended", extended, "storage entries");
}

async function run() {
  const poll = createKeeper({
    now,
    prices: ledger.prices,
    async sample(expiry) {
      console.log("Keeper · Recorded", expiry, await relay("sample", expiry));
    },
  });
  let preserveAt = 0;
  do {
    await poll();
    if (Date.now() >= preserveAt) {
      preserveAt = Date.now() + PRESERVE_MS;
      await preserve().catch(() => {
        console.warn("Keeper · Retrying storage in ten minutes");
        preserveAt = Date.now() + 600_000;
      });
    }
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
