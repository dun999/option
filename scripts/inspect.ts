import { decodeOpening, decodeSignals, readCall } from "../src/evidence";
import { contractId } from "../src/network";
import { fmt } from "../src/protocol";

// Show everything the public ledger holds about a transaction.
const utc = (seconds: number) => new Date(seconds * 1000).toISOString();
const print = (label: string, value: unknown) =>
  console.log("    " + label.padEnd(18), value);

async function inspect(hash: string) {
  const { call, ledger, closedAt } = await readCall(hash);
  if (call.contract !== contractId)
    throw Error(`${hash} calls another contract: ${call.contract}`);
  console.log(`\n${call.method} · ledger ${ledger} · ${utc(closedAt)}`);
  print("Sent by", call.submitter);
  if (call.method === "open") {
    const { trade, expiry, deadline, buyer, seller } = decodeOpening(call);
    print("Trade", trade);
    print("Expiry", utc(expiry));
    print("Deadline", utc(deadline));
    for (const [side, leg] of Object.entries({ buyer, seller })) {
      console.log(`  The ${side}'s funding proof (${leg.proofBytes} bytes)`);
      for (const nullifier of leg.nullifiers) print("Nullifier", nullifier);
      print("Change", leg.change);
      print("Tree root", leg.root);
    }
    return;
  }
  if (call.method === "deposit") {
    const [owner, key, salt, value] = call.args;
    print("Deposited by", owner);
    print("Note's key", key);
    print("Note's salt", salt);
    print("Amount", "$" + fmt(String(value)));
    return;
  }
  const { recipient, signals } = decodeSignals(call);
  if (recipient) print("Paid to", recipient);
  for (const [index, proof] of signals.entries()) {
    console.log(`  Proof ${index + 1}`);
    for (const [label, value] of proof)
      print(label, label === "Amount paid out" ? "$" + fmt(value) : value);
  }
}

async function run() {
  const hashes = process.argv.slice(2);
  if (!hashes.length || hashes.some((hash) => !/^[a-f0-9]{64}$/i.test(hash)))
    throw Error("Usage: npm run inspect -- <transaction-hash> [...]");
  for (const hash of hashes) await inspect(hash);
  console.log(
    "\nNo asset, direction, strike, size, premium or cap appears above.",
  );
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
