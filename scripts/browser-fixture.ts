import assert from "node:assert/strict";
import {
  Account,
  nativeToScVal,
  Networks,
  scValToNative,
  SorobanDataBuilder,
  Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import type { Page } from "playwright";
import { calls, tx } from "../src/chain";
import { createDealer } from "../src/dealer/dealer";
import type { Data, PricePoint } from "../src/market-data";
import { backup } from "../src/privacy";
import {
  commitment,
  isFundingProof,
  newNote,
  nf,
  now,
  units,
} from "../src/protocol";
import { prove } from "../src/server/prover";
import type { State } from "../src/vault/model";
import { syncVault } from "../src/vault/sync";
import { create } from "../src/vault/wallet";

const SPONSOR = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const HASH = "a".repeat(64);
const UNKNOWN_NULLIFIER = "";
// The SDK also decodes these two parts of a receipt. Neither holds anything
// here: a successful result without operations, and empty metadata.
const EMPTY_RESULT = Buffer.from(
  "64".padStart(16, "0") + "0".repeat(24),
  "hex",
);
const EMPTY_META = Buffer.from("3".padStart(8, "0") + "0".repeat(40), "hex");

function markets(): Data {
  const time = Date.now();
  const BTC = [2, 1, 0].map((offset): PricePoint => [
    time - offset * 300_000,
    45000,
  ]);
  return { series: { BTC } };
}

// Keep the wallet, dealer, encryption, proofs and RPC decoding real. Only the
// feed, the ledger and the relay's receipt are simulated in this test.
export function offlineLedger() {
  const notes = new Map<string, string>();
  const spent = new Set<string>();
  const opened = new Set<string>();
  const transactionData = new SorobanDataBuilder().build().toXDR("base64");
  let latest = "";

  let dealerState: State | undefined;
  const unused = () => Promise.reject(Error("Not part of this test"));
  const dealer = createDealer({
    account: {
      address: SPONSOR,
      balance: async () => BigInt(units(10_000)),
      faucet: unused,
      deposit: async (note) => notes.set(commitment(note), nf(note)),
    },
    client: {
      prove,
      recent: async () => [...notes.keys()],
      relay: unused,
      ledger: { status: unused, prices: unused },
    },
    sync: (state) =>
      syncVault(state, {
        status: async (id) => (opened.has(id) ? 1 : 0),
        prices: unused,
        unspent: async (id, nullifier) =>
          notes.has(id) && !spent.has(nullifier),
      }),
    markets: async () => markets(),
    store: {
      load: () => dealerState,
      save: (state) => {
        dealerState = state;
      },
    },
    now,
    log() {},
  });

  function rpc(method: string, params: { transaction: string }) {
    if (method === "getTransaction")
      return {
        status: "SUCCESS",
        ledger: 1,
        createdAt: String(now()),
        envelopeXdr: latest,
        resultXdr: EMPTY_RESULT.toString("base64"),
        resultMetaXdr: EMPTY_META.toString("base64"),
      };
    assert.equal(method, "simulateTransaction");
    return {
      minResourceFee: "0",
      transactionData,
      results: [{ xdr: simulate(params.transaction).toXDR("base64") }],
    };
  }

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
        const result = { latestLedger: 1, ...rpc(method, params) };
        return route.fulfill({ json: { jsonrpc: "2.0", id, result } });
      }
      if (url.origin !== new URL(origin).origin) return route.abort();
      if (url.pathname === "/api/markets")
        return route.fulfill({ json: markets() });
      if (url.pathname === "/api/dealer") {
        if (request.method() === "GET")
          return route.fulfill({ json: { maxCap: 1000, maxDays: 7 } });
        const { code } = request.postDataJSON();
        await dealer.maintain();
        return route.fulfill({ json: { code: await dealer.quote(code) } });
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
          // Like the real ledger, this one cannot tell which nullifier belongs
          // to a change note.
          assert(ring.every((note) => notes.has(note)));
          assert(
            ring.some((note) =>
              [nullifier, UNKNOWN_NULLIFIER].includes(notes.get(note)!),
            ),
          );
          assert(!spent.has(nullifier));
          spent.add(nullifier);
          notes.set(change, UNKNOWN_NULLIFIER);
        }
        opened.add(id);
        const account = new Account(SPONSOR, "0");
        latest = tx(account, calls.open(buyer, seller)).toXDR();
        return route.fulfill({ json: { hash: HASH } });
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
