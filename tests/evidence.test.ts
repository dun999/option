import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Account, StrKey } from "@stellar/stellar-sdk";
import { calls, tx } from "../src/chain";
import {
  CONTRACT_ERRORS,
  ContractError,
  parseContractError,
} from "../src/contract-errors";
import deployment from "../src/deployment.json";
import {
  compareWithTerms,
  decodeCall,
  decodeOpening,
  decodeSettlement,
} from "../src/evidence";
import { key, random, tradeId, units, type Terms } from "../src/protocol";

const sender = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 7));
const terms: Terms = {
  t: [
    "0",
    "0",
    units(50_000),
    units(0.2),
    units(20),
    units(100),
    key(random()),
    key(random()),
    random(),
  ],
  expiry: 1_800_000_000,
  deadline: 1_799_999_000,
};
const funding = (side: number, patch: Record<number, string> = {}) => {
  const s = [
    tradeId(terms),
    random(),
    random(),
    String(terms.expiry),
    String(terms.deadline),
    String(side),
    ...Array.from({ length: 4 }, random),
  ];
  for (const [index, value] of Object.entries(patch)) s[+index] = value;
  return { p: "ab".repeat(256), s };
};
const submitted = (operation: Parameters<typeof tx>[1]) =>
  decodeCall(tx(new Account(sender, "1"), operation).toEnvelope());

test("the public record is decoded from the transaction itself", () => {
  const [buyer, seller] = [funding(0), funding(1)];
  const call = submitted(calls.open(buyer, seller));
  assert.equal(call.submitter, sender);
  assert.equal(call.contract, deployment.id);
  const opening = decodeOpening(call);
  assert.deepEqual(opening, {
    trade: tradeId(terms),
    expiry: terms.expiry,
    deadline: terms.deadline,
    buyer: {
      proofBytes: 256,
      nullifier: buyer.s[1],
      change: buyer.s[2],
      candidates: buyer.s.slice(6),
    },
    seller: {
      proofBytes: 256,
      nullifier: seller.s[1],
      change: seller.s[2],
      candidates: seller.s.slice(6),
    },
  });
  const settled = submitted(
    calls.settle({ p: buyer.p, s: [tradeId(terms), "1", "2", "300", "200"] }),
  );
  assert.deepEqual(decodeSettlement(settled), {
    trade: tradeId(terms),
    payouts: ["1", "2"],
    expiry: 300,
  });
  assert.throws(() => decodeOpening(settled));
  assert.throws(() => decodeSettlement(call));
  for (const other of [funding(1, { 0: "5" }), funding(1, { 3: "5" }), buyer])
    assert.throws(
      () => decodeOpening(submitted(calls.open(buyer, other))),
      /one trade/,
    );
});

test("the comparison detects other terms and a leaked amount", () => {
  const publicFields = {
    hash: "",
    ledger: 1,
    closedAt: 1,
    submitter: sender,
    contract: deployment.id,
  };
  const read = (patch = {}) => ({
    ...publicFields,
    ...decodeOpening(submitted(calls.open(funding(0, patch), funding(1)))),
  });
  assert.deepEqual(compareWithTerms(read(), terms), {
    committed: true,
    published: 15,
    exposed: [],
  });
  const other = { ...terms, t: [...terms.t] };
  other.t[2] = units(51_000);
  assert.equal(compareWithTerms(read(), other).committed, false);
  assert.deepEqual(
    compareWithTerms(read({ 2: terms.t[2], 7: terms.t[5] }), terms).exposed,
    ["strike", "cap"],
  );
});

test("every contract error has an explanation", () => {
  const source = readFileSync("contracts/src/error.rs", "utf8");
  const codes = [...source.matchAll(/^ {4}\w+ = (\d+),$/gm)].map(([, n]) => +n);
  assert(codes.length > 10);
  assert.deepEqual(Object.keys(CONTRACT_ERRORS).map(Number), codes);
  const error = parseContractError(
    'HostError: Error(Contract, #7)\n\nEvent log: ["failing with contract error", 7]',
  );
  assert(error instanceof ContractError);
  assert.match(error.message, /expired/);
  assert.equal(parseContractError("HostError: Error(Budget, #1)"), undefined);
  assert.match(new ContractError(99).message, /99/);
});
