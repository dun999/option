import deployment from "../src/deployment.json";
import { decodeOpening, decodeSettlement, readCall } from "../src/evidence";

// Show everything the public ledger holds about a trade.
const utc = (seconds: number) => new Date(seconds * 1000).toISOString();

async function inspect(hash: string) {
  const { call, ledger, closedAt } = await readCall(hash);
  if (call.contract !== deployment.id)
    throw Error(`${hash} calls another contract: ${call.contract}`);
  console.log(`\n${call.method} · ledger ${ledger} · ${utc(closedAt)}`);
  console.log("  Sent by   ", call.submitter);
  if (call.method === "open") {
    const { trade, expiry, deadline, buyer, seller } = decodeOpening(call);
    console.log("  Trade     ", trade);
    console.log("  Expiry    ", utc(expiry));
    console.log("  Deadline  ", utc(deadline));
    for (const [side, leg] of Object.entries({ buyer, seller })) {
      console.log(`  The ${side}'s funding proof (${leg.proofBytes} bytes)`);
      console.log("    Nullifier ", leg.nullifier);
      console.log("    Change    ", leg.change);
      console.log("    Candidates", leg.candidates.join("\n               "));
    }
  } else {
    const { trade, payouts, expiry } = decodeSettlement(call);
    console.log("  Trade     ", trade);
    console.log("  Expiry    ", utc(expiry));
    console.log("  New notes ", payouts.join("\n             "));
  }
}

async function run() {
  const hashes = process.argv.slice(2);
  if (!hashes.length || hashes.some((hash) => !/^[a-f0-9]{64}$/i.test(hash)))
    throw Error("Usage: npm run inspect -- <open-or-settle-hash> [...]");
  for (const hash of hashes) await inspect(hash);
  console.log(
    "\nNo asset, direction, strike, size, premium or cap appears above.",
  );
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
