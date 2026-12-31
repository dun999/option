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
import { contractId } from "../src/network";
import {
  compareWithTerms,
  decodeCall,
  decodeOpening,
  decodeSignals,
  readCall,
} from "../src/evidence";
import { hex, key, random, tradeId, units, type Terms } from "../src/protocol";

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
    random(),
    String(terms.expiry),
    String(terms.deadline),
    String(side),
    random(),
  ];
  for (const [index, value] of Object.entries(patch)) s[+index] = value;
  return { p: "ab".repeat(256), s };
};
const submitted = (operation: Parameters<typeof tx>[1]) =>
  decodeCall(tx(new Account(sender, "1"), operation).toXDR());

test("the public record is decoded from the transaction itself", () => {
  const [buyer, seller] = [funding(0), funding(1)];
  const call = submitted(calls.open(buyer, seller));
  assert.equal(call.submitter, sender);
  assert.equal(call.contract, contractId);
  const opening = decodeOpening(call);
  assert.deepEqual(opening, {
    trade: tradeId(terms),
    expiry: terms.expiry,
    deadline: terms.deadline,
    buyer: {
      proofBytes: 256,
      nullifiers: buyer.s.slice(1, 3),
      change: buyer.s[3],
      root: buyer.s[7],
    },
    seller: {
      proofBytes: 256,
      nullifiers: seller.s.slice(1, 3),
      change: seller.s[3],
      root: seller.s[7],
    },
  });
  const settled = submitted(
    calls.settle({ p: buyer.p, s: [tradeId(terms), "1", "2", "300"] }),
  );
  assert.deepEqual(decodeSignals(settled).signals, [
    [
      ["Trade", tradeId(terms)],
      ["New note 1", "1"],
      ["New note 2", "2"],
      ["Expiry", "300"],
    ],
  ]);
  const { p } = buyer;
  const numbers = (count: number) =>
    Array.from({ length: count }, (_, i) => String(i));
  const withdrawal = decodeSignals(
    submitted(calls.spend(sender, { p, s: numbers(8) })),
  );
  assert.equal(withdrawal.recipient, sender);
  assert.deepEqual(withdrawal.signals[0][5], ["Amount paid out", "5"]);
  const sale = decodeSignals(
    submitted(calls.transfer({ p, s: numbers(5) }, { p, s: numbers(8) })),
  );
  assert.equal(sale.recipient, undefined);
  assert.deepEqual(
    sale.signals.map((proof) => proof.length),
    [5, 8],
  );
  assert.throws(() => decodeOpening(settled));
  assert.throws(() => decodeSignals(call));
  for (const other of [funding(1, { 0: "5" }), funding(1, { 4: "5" }), buyer])
    assert.throws(
      () => decodeOpening(submitted(calls.open(buyer, other))),
      /one trade/,
    );
});

test("an old transaction is read from the archive and must match its hash", async () => {
  const transaction = tx(
    new Account(sender, "1"),
    calls.open(funding(0), funding(1)),
  );
  const hash = hex(transaction.hash());
  const record = { envelope: transaction.toXDR(), ledger: 7, closedAt: 9 };
  const dropped = async () => undefined;
  const archive = async () => record;
  const { call, ledger, closedAt } = await readCall(hash, [dropped, archive]);
  assert.deepEqual([call.method, ledger, closedAt], ["open", 7, 9]);
  await assert.rejects(
    readCall("0".repeat(64), [dropped, archive]),
    /different transaction/,
  );
  await assert.rejects(readCall(hash, [dropped, dropped]), /no record/);
});

test("the comparison detects other terms and a leaked amount", () => {
  const publicFields = {
    hash: "",
    ledger: 1,
    closedAt: 1,
    submitter: sender,
    contract: contractId,
  };
  const read = (patch = {}) => ({
    ...publicFields,
    ...decodeOpening(submitted(calls.open(funding(0, patch), funding(1)))),
  });
  assert.deepEqual(compareWithTerms(read(), terms), {
    committed: true,
    published: 11,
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
