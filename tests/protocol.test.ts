import assert from "node:assert/strict";
import test from "node:test";
import {
  commitment,
  fund,
  isTerms,
  newNote,
  nf,
  outcome,
  output,
  pot,
  PRICE_LIMIT,
  spend,
  stake,
  units,
  type Terms,
} from "../src/protocol";
import { NoteTree } from "../src/tree";
import { fakeProve } from "./simulation";

const terms: Terms = {
  expiry: 1_800_000_000,
  deadline: 1_799_999_000,
  t: ["0", "0", units(100), units(0.5), units(1), units(5), "1", "2", "3"],
};

test("decimal amounts round once to the nearest micro-unit", () => {
  assert.equal(units("0.0001245"), "125");
  assert.equal(units(0.0001245), "125");
  assert.equal(units("1.9999995"), "2000000");
  assert.equal(units("4.99e-7"), "0");
  assert.equal(units("5e-7"), "1");
  assert.equal(units("2e+3"), "2000000000");
  assert.equal(units("0e99999"), "0");
  for (const value of ["", ".", "-1", "1x", Infinity, NaN])
    assert.throws(() => units(value), /decimal/);
});

test("stored terms can expire but must retain the wire format and five-minute expiry intervals", () => {
  assert(isTerms(terms));
  assert(!isTerms({ ...terms, deadline: terms.expiry }));
  assert(!isTerms({ ...terms, expiry: terms.expiry + 1 }));
  for (const [index, value] of [
    [0, "25"],
    [1, "2"],
    [2, "1.5"],
    [3, "0"],
    [4, units(5)],
    [5, "-1"],
  ] as const) {
    const t = terms.t.slice();
    t[index] = value;
    assert(!isTerms({ ...terms, t }));
  }
});

test("both directions floor fractional micro-units and credit the seller the remainder", () => {
  for (const side of ["0", "1"]) {
    const contract = structuredClone(terms);
    contract.t[1] = side;
    const direction = side === "0" ? 1n : -1n;
    const strike = BigInt(contract.t[2]);
    for (const [difference, payout] of [
      [-1n, 0n],
      [1n, 0n],
      [3n, 1n],
      [10_000_000n, 5_000_000n],
      [12_000_001n, 5_000_000n],
    ]) {
      const price = String(strike + direction * difference);
      assert.equal(outcome(contract, price, 0), String(payout));
      assert.equal(outcome(contract, price, 1), String(6_000_000n - payout));
    }
    assert.equal(outcome(contract, "0", 0), units(1));
    assert.equal(outcome(contract, "0", 1), units(5));
    assert.throws(() => outcome(contract, String(PRICE_LIMIT), 0), /pending/);
    assert.throws(() => outcome(contract, "-1", 0), /Invalid oracle/);
  }
});

// The circuits enforce the same rule. This check fails earlier, and says why.
test("a spend must account for all of the money", async () => {
  const notes = [newNote(units(10)), newNote(units(5))];
  const tree = new NoteTree(notes.map(commitment));
  const pay = (amount: number, first: number, second: number) =>
    spend(
      fakeProve,
      notes,
      tree,
      BigInt(units(amount)),
      ["1", "2"],
      [output(newNote(units(first))), output(newNote(units(second)))],
    );
  const { s } = await pay(5, 4, 6);
  assert.deepEqual(s.slice(0, 2), notes.map(nf));
  assert.deepEqual(s.slice(4), [tree.root, units(5), "1", "2"]);
  await assert.rejects(pay(6, 4, 6), /do not match the money/);
  await assert.rejects(pay(5, 4, 5), /do not match the money/);
  const poor = [newNote(units(0.5))];
  const own = new NoteTree(poor.map(commitment));
  await assert.rejects(fund(fakeProve, terms, 0, poor, own), /do not cover/);
});

test("each side stakes its own amount, and closing splits exactly the pot", () => {
  assert.equal(stake(terms, 0), units(1));
  assert.equal(stake(terms, 1), units(5));
  assert.equal(pot(terms), BigInt(units(6)));
});
