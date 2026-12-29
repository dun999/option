import assert from "node:assert/strict";
import {
  nativeToScVal,
  Networks,
  scValToNative,
  SorobanDataBuilder,
  Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import type { Page } from "playwright";
import { backup } from "../src/privacy";
import {
  commitment,
  isFundingProof,
  newNote,
  nf,
  units,
} from "../src/protocol";
import { create } from "../src/vault/wallet";

// Keep the browser's wallet, encryption, proof generation and RPC decoding real.
// Only the feed, ledger reads and opening receipt are simulated in this test.
export function offlineLedger() {
  const notes = new Map<string, string>();
  const spent = new Set<string>();
  const opened = new Set<string>();
  const transactionData = new SorobanDataBuilder().build().toXDR("base64");

  function simulate(envelope: string) {
    const [operation] = new Transaction(envelope, Networks.TESTNET).operations;
    assert(operation.type === "invokeHostFunction");
    assert(operation.func.type === "hostFunctionTypeInvokeContract");
    const { functionName, args } = operation.func.invokeContract;
    const [id, nullifier] = args.map((value) => String(scValToNative(value)));
    switch (String(functionName)) {
      case "balance":
        return nativeToScVal(0n, { type: "u64" });
      case "recent":
        return xdr.ScVal.scvVec(
          [...notes.keys()].map((n) =>
            nativeToScVal(BigInt(n), { type: "u256" }),
          ),
        );
      case "note":
        return nativeToScVal(notes.has(id) && !spent.has(nullifier));
      case "status":
        return nativeToScVal(opened.has(id) ? 1 : 0, { type: "u32" });
      default:
        throw Error("Unexpected contract read");
    }
  }

  return async function provision(page: Page, origin: string, pass: string) {
    const session = await create(pass, true);
    const input = newNote(units(1000));
    session.v.notes.push(input);
    notes.set(commitment(input), nf(input));

    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === "https://soroban-testnet.stellar.org") {
        const { id, method, params } = request.postDataJSON();
        assert.equal(method, "simulateTransaction");
        const result = simulate(params.transaction);
        return route.fulfill({
          json: {
            jsonrpc: "2.0",
            id,
            result: {
              latestLedger: 1,
              minResourceFee: "0",
              transactionData,
              results: [{ xdr: result.toXDR("base64") }],
            },
          },
        });
      }
      if (url.origin !== new URL(origin).origin) return route.abort();
      if (url.pathname === "/api/markets") {
        const time = Date.now();
        const BTC = [2, 1, 0].map((offset) => [time - offset * 300_000, 45000]);
        return route.fulfill({ json: { series: { BTC } } });
      }
      if (url.pathname === "/api/relay") {
        const { method, args } = request.postDataJSON();
        assert.equal(method, "open");
        const [buyer, seller] = args;
        assert(isFundingProof(buyer) && isFundingProof(seller));
        const id = buyer.s[0];
        assert.equal(id, seller.s[0]);
        assert(!opened.has(id));
        for (const [side, proof] of [buyer, seller].entries()) {
          const [, nullifier, change, , , role, ...ring] = proof.s;
          assert.equal(role, String(side));
          assert(ring.some((note) => notes.get(note) === nullifier));
          assert(!spent.has(nullifier));
          spent.add(nullifier);
          notes.set(change, "");
        }
        opened.add(id);
        return route.fulfill({ json: { hash: "a".repeat(64) } });
      }
      assert(!url.pathname.startsWith("/api/"));
      return route.continue();
    });

    return {
      name: "test.option",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(await backup(session)),
    };
  };
}
