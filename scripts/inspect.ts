import { server, calls, read, send } from "../src/chain";
import { Keypair, scValToNative, Address } from "@stellar/stellar-sdk";
import { strict as assert } from "node:assert";
import { now, MARKET_COUNT, EXPIRY_INTERVAL_SECONDS } from "../src/protocol";
import deployment from "../src/deployment.json";
async function run() {
  const hashes = process.argv.slice(2);
  if (
    !hashes.length ||
    hashes.some((h) => h !== "oracle" && !/^[a-f0-9]{64}$/i.test(h))
  )
    throw Error(
      "Usage: npm run inspect -- <open-or-settle-transaction-hash> [...]",
    );
  for (const hash of hashes) {
    if (hash === "oracle") {
      process.loadEnvFile(".env.local");
      const t =
        Math.floor(now() / EXPIRY_INTERVAL_SECONDS) * EXPIRY_INTERVAL_SECONDS -
        8100;
      const sponsor = Keypair.fromSecret(process.env.SPONSOR_SECRET!);
      const hash = await send(sponsor, calls.sample(t, 0, MARKET_COUNT));
      const px = await read(calls.batch(t));
      console.log(
        "Archived batch",
        hash,
        t,
        "BTC",
        String(px[0]),
        "MATIC",
        String(px[15]),
      );
      assert(px[0] > 0n && px[15] === 0n);
      continue;
    }
    const r = await server.getTransaction(hash);
    if (r.status === "NOT_FOUND")
      throw Error(
        "Testnet RPC could not find " +
          hash +
          ". Confirm the hash or use a fresh demo if the transaction has aged out.",
      );
    assert.equal(r.status, "SUCCESS", "Transaction failed on Testnet");
    const envelope = r.envelopeXdr;
    assert(envelope.type === "envelopeTypeTx");
    const { operations } = envelope.v1.tx;
    assert.equal(operations.length, 1);
    const { body } = operations[0];
    assert(body.type === "invokeHostFunction");
    const { hostFunction } = body.invokeHostFunctionOp;
    assert(hostFunction.type === "hostFunctionTypeInvokeContract");
    const op = hostFunction.invokeContract;
    assert.equal(
      Address.fromScAddress(op.contractAddress).toString(),
      deployment.id,
    );
    const method = String(op.functionName);
    const args = op.args.map((x) => {
      const value: unknown = scValToNative(x);
      assert(Array.isArray(value) || value instanceof Uint8Array);
      return value;
    });
    const shape = args.map((x) =>
      Array.isArray(x) ? x.length + " scalars" : x.length + " bytes",
    );
    console.log(hash, r.ledger, method, shape);
    if (method === "open") {
      assert.deepEqual(shape, [
        "256 bytes",
        "10 scalars",
        "256 bytes",
        "10 scalars",
      ]);
      assert(Array.isArray(args[1]) && Array.isArray(args[3]));
      assert.equal(args[1][0], args[3][0]);
      assert.equal(args[1][3], args[3][3]);
      assert.equal(args[1][4], args[3][4]);
      assert.equal(args[1][5], 0n);
      assert.equal(args[3][5], 1n);
    } else if (method === "settle")
      assert.deepEqual(shape, ["256 bytes", "5 scalars"]);
    else throw Error("Expected open or settle");
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
