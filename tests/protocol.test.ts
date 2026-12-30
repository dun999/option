import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  loadDemo,
  newWallets,
  saveDemo,
  type Trade,
} from "../scripts/demo-state";
import {
  commitment,
  fund,
  isTerms,
  key,
  newNote,
  nf,
  outcome,
  PRICE_LIMIT,
  tradeId,
  units,
  type Terms,
} from "../src/protocol";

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

test("demo checkpoints preserve both notes and reject mismatched or truncated recovery data", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "option-demo-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "demo-call.json");
  const wallets = newWallets();
  saveDemo(path, wallets);
  assert.deepEqual(loadDemo(path, "call"), wallets);
  if (process.platform !== "win32")
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  const draft = structuredClone(terms);
  draft.t.splice(6, 2, ...wallets.keys.map(key));
  const change: Trade["change"] = [newNote(units(1999)), newNote(units(1995))];
  const funding = (side: 0 | 1) => ({
    p: "0".repeat(512),
    s: [
      tradeId(draft),
      nf(wallets.notes[side]),
      commitment(change[side]),
      String(draft.expiry),
      String(draft.deadline),
      String(side),
      ...Array<string>(4).fill(commitment(wallets.notes[side])),
    ],
  });
  const trade: Trade = {
    ...wallets,
    terms: draft,
    change,
    openArgs: [funding(0), funding(1)],
  };
  saveDemo(path, trade);
  assert.deepEqual(await readdir(directory), ["demo-call.json"]);
  assert.deepEqual(loadDemo(path, "call"), trade);
  assert.throws(() => loadDemo(path, "put"), /Cannot resume/);
  assert.throws(() => loadDemo(path, "refund"), /Cannot resume/);
  trade.change[0].value = "0";
  saveDemo(path, trade);
  assert.throws(() => loadDemo(path, "call"), /Cannot resume/);
  await writeFile(path, "{");
  assert.throws(() => loadDemo(path, "call"), /Cannot resume/);
});

test("a spend never points out which candidate is real", async () => {
  const note = newNote(units(10));
  const id = commitment(note);
  async function candidates(recent: string[]) {
    let ring: string[] = [];
    const capture = fund(
      async (_, witness) => {
        ring = witness.ring as string[];
        throw Error("captured");
      },
      terms,
      0,
      note,
      recent,
    );
    await assert.rejects(capture, /captured/);
    assert.equal(ring.length, 4);
    assert(ring.includes(id));
    return ring;
  }

  const many = ["1", "2", "3", "4", "5", id];
  assert.equal(new Set(await candidates(many)).size, 4);

  // With one other note, either one can be the repeated one. The chance of
  // missing a case in 300 draws is below 1 in 10^30.
  const copies = new Set<number>();
  for (let i = 0; i < 300; i++) {
    const ring = await candidates(["1", id]);
    copies.add(ring.filter((candidate) => candidate === id).length);
  }
  assert.deepEqual([...copies].sort(), [1, 2, 3]);
});
