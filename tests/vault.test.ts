import assert from "node:assert/strict";
import test from "node:test";
import { poseidon2 } from "poseidon-lite";
import { EMPTY_ROOT, LEVELS, NoteTree, NOTES_PER_TREE } from "../src/tree";
import { backup, restore } from "../src/privacy";
import {
  commitment,
  key,
  newNote,
  nf,
  now,
  random,
  STATUS,
  total,
  tradeId,
  units,
  type Note,
  type Side,
  type Terms,
} from "../src/protocol";
import { contractId } from "../src/network";
import { isVault, type Deal, type State } from "../src/vault/model";
import {
  covering,
  gather,
  InsufficientFunds,
  withdraw,
  type Vault,
} from "../src/vault/notes";
import { syncVault } from "../src/vault/sync";
import { create } from "../src/vault/wallet";
import { createSimulation, fakeProve } from "./simulation";

const pass = "local test passphrase";
const soon = () => Math.ceil(now() / 300) * 300;

function terms(expiry: number, keys: [string, string]): Terms {
  return {
    t: [
      "0",
      "0",
      units(100000),
      units(0.01),
      units(100),
      units(500),
      ...keys,
      random(),
    ],
    expiry,
    deadline: expiry - 1800,
  };
}

function deal(side: Side, expiry: number, until = expiry - 1800): Deal {
  const secret = random();
  const keys: [string, string] = [key(random()), key(random())];
  keys[side] = key(secret);
  return {
    side,
    secret,
    status: STATUS.unknown,
    inputs: [newNote(units(1000))],
    change: newNote(units(side === 0 ? 900 : 500)),
    until,
    exits: [],
    terms: terms(expiry, keys),
  };
}

const memory = (state: State): Vault & { saves: number } => ({
  saves: 0,
  state: () => state,
  async addNotes(notes) {
    this.saves++;
    state = { ...state, notes: [...state.notes, ...notes] };
  },
});

test("large encrypted backups round trip and malformed snapshots are rejected", async () => {
  const session = await create(pass, "Local");
  session.v.links.push({ label: "Offer · BTC", code: "x".repeat(200_000) });
  session.v.deals.push(deal(1, soon()));
  const encrypted = await backup(session);
  assert.deepEqual(await restore(pass, encrypted), session);
  await assert.rejects(
    restore(pass, encrypted + ".extra"),
    /incompatible backup/,
  );
  for (const damage of [
    (d: Deal) => d.terms.t.pop(),
    (d: Deal) => (d.secret = "1"),
    (d: Deal) => (d.inputs = []),
    (d: Deal) => (d.until = 0),
  ]) {
    const copy = structuredClone(session);
    damage(copy.v.deals[0]);
    assert(!isVault(copy.v));
    await assert.rejects(
      restore(pass, await backup(copy)),
      /incompatible backup/,
    );
  }
});

test("the note tree matches a direct computation, however it grows", () => {
  const notes = Array.from({ length: 300 }, (_, i) => String(i + 1));
  const root = (leaves: string[]) => {
    let nodes = leaves;
    let empty = "0";
    for (let level = 0; level < LEVELS; level++) {
      nodes = Array.from({ length: Math.ceil(nodes.length / 2) }, (_, i) =>
        poseidon2([nodes[2 * i], nodes[2 * i + 1] ?? empty]).toString(),
      );
      empty = poseidon2([empty, empty]).toString();
    }
    return nodes[0] ?? empty;
  };
  assert.equal(new NoteTree().root, EMPTY_ROOT);
  assert.equal(root([]), EMPTY_ROOT);
  const whole = new NoteTree(notes);
  assert.equal(whole.root, root(notes));
  const grown = new NoteTree();
  for (let i = 0; i < notes.length; i += 2) grown.add(notes.slice(i, i + 2));
  assert.equal(grown.root, whole.root);

  for (const index of [0, 1, 63, 64, 299]) {
    const place = grown.locate(notes[index]);
    let node = notes[index];
    place.siblings.forEach((sibling, level) => {
      const right = (place.index >> level) & 1;
      node = poseidon2(right ? [sibling, node] : [node, sibling]).toString();
    });
    assert.equal(node, whole.root);
  }
  assert.throws(() => whole.locate("999"), /no such note/);
  assert.equal(whole.generation("1"), 0);
  assert.equal(NOTES_PER_TREE, 2 ** LEVELS);
});

test("a pending offer reserves its notes until nobody can accept it", async () => {
  const { v } = await create(pass, "Local");
  const venue = createSimulation({ now });
  const active = deal(1, soon() + 3600, now() + 60);
  const expired = deal(1, soon() + 3600, now() - 1);
  v.notes = [...active.inputs, ...expired.inputs, newNote("0")];
  v.deals = [active, expired];
  for (const note of v.notes) venue.deposit(note);
  // This one never reached the ledger.
  v.notes.push(newNote(units(5)));
  const { available, state } = await syncVault(v, venue.ledger());
  assert.deepEqual(available, expired.inputs);
  assert.deepEqual(state, v);
});

test("settled trades share one price lookup and recover each payout once", async () => {
  const { v } = await create(pass, "Local");
  const expiry = soon() - 300;
  const [buyer, seller] = [deal(0, expiry), deal(1, expiry)];
  v.deals = [buyer, seller];
  const venue = createSimulation({ now });
  venue.setPrice(0, units(120000));
  await venue.relay("sample", expiry);
  const settle = async ({ terms, change, inputs }: Deal) => {
    for (const note of [...inputs, change]) venue.deposit(note);
    venue.trades.set(tradeId(terms), STATUS.open);
    const prices = venue.prices.get(expiry)!.map(String);
    const proof = await fakeProve("settle", { ...terms, prices });
    await venue.relay("settle", { p: proof.p, s: proof.s.slice(0, 4) });
  };
  await settle(buyer);
  await settle(seller);

  let lookups = 0;
  const ledger = venue.ledger();
  const source = {
    ...ledger,
    prices: (time: number) => (lookups++, ledger.prices(time)),
  };
  const synced = await syncVault(v, source);
  assert.equal(lookups, 1);
  assert.deepEqual(
    synced.available.map(({ value }) => value).sort(),
    [200, 400, 500, 900].map(units).sort(),
  );
  assert.equal(synced.state.deals[0].price, units(120000));
  assert.equal(synced.state.deals[0].received, units(200));
  const again = await syncVault(synced.state, source);
  assert.deepEqual(again.state, synced.state);
  assert.equal(lookups, 1, "a finished trade needs no further reads");
  assert.equal(v.deals[0].status, STATUS.unknown);
});

test("a failed read leaves the previous snapshot intact", async () => {
  const { v } = await create(pass, "Local");
  v.deals = [deal(0, soon() - 300)];
  const original = structuredClone(v);
  const venue = createSimulation({ now });
  venue.trades.set(tradeId(v.deals[0].terms), STATUS.settled);
  await assert.rejects(syncVault(v, venue.ledger()), /pending/);
  const offline = {
    ...venue.ledger(),
    notes: async () => assert.fail("offline"),
  };
  venue.trades.set(tradeId(v.deals[0].terms), STATUS.open);
  await assert.rejects(syncVault(v, offline), /offline/);
  // A server that is behind knows the trade ended but not its notes yet.
  venue.trades.set(tradeId(v.deals[0].terms), STATUS.closed);
  await assert.rejects(syncVault(v, venue.ledger()), /still updating/);
  assert.deepEqual(v, original);
});

test("a note list that does not match the ledger's root is refused", async () => {
  const venue = createSimulation({ now });
  venue.deposit(newNote("5"));
  const { createLedger } = await import("../src/vault/ledger");
  const ledger = createLedger({
    ...venue.source,
    download: async (known) => ({
      ...(await venue.source.download(known)),
      root: "1",
    }),
  });
  await assert.rejects(ledger.notes(), /does not match/);
});

test("the smallest note or pair that covers an amount is chosen", () => {
  const notes = ["9007199254740993", "4", "3", "9007199254740992"].map(newNote);
  const tree = new NoteTree(notes.map(commitment));
  const pick = (minimum: string, from = notes) =>
    covering(from, BigInt(minimum), tree)?.map(({ value }) => value);
  assert.deepEqual(pick("3"), ["3"]);
  assert.deepEqual(pick("9007199254740993"), ["9007199254740993"]);
  assert.deepEqual(pick("5", notes.slice(1, 3)), ["3", "4"]);
  assert.deepEqual(pick("9007199254740995"), ["3", "9007199254740992"]);
  assert.equal(pick("8", notes.slice(1, 3)), undefined);
  assert.equal(pick("18014398509481986"), undefined);
});

test("small notes are joined to cover an amount, and withdrawals keep the rest", async () => {
  const { v } = await create(pass, "Local");
  const venue = createSimulation({ now });
  const client = {
    prove: fakeProve,
    relay: venue.relay,
    ledger: venue.ledger(),
  };
  v.notes = [10, 20, 30, 40, 50].map((value) => newNote(units(value)));
  for (const note of v.notes) venue.deposit(note);
  const vault = memory(v);
  const held = async () => {
    const { available } = await syncVault(vault.state(), venue.ledger());
    return total(available);
  };

  const { notes } = await gather(client, vault, BigInt(units(140)));
  assert(notes.length <= 2 && total(notes) >= BigInt(units(140)));
  assert.equal(await held(), BigInt(units(150)));

  const to = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  await withdraw(client, vault, BigInt(units(145.5)), to);
  assert.deepEqual(venue.paid, [{ to, amount: BigInt(units(145.5)) }]);
  assert.equal(await held(), BigInt(units(4.5)));
  await withdraw(client, vault, BigInt(units(4.5)), contractId);
  assert.equal(await held(), 0n);

  await assert.rejects(
    gather(client, vault, 1n),
    (error) => error instanceof InsufficientFunds && error.missing === 1n,
  );
  await assert.rejects(withdraw(client, vault, 0n, to), /above zero/);
});

test("new secrets are saved before anything is sent", async () => {
  const { v } = await create(pass, "Local");
  const venue = createSimulation({ now });
  const note: Note = newNote(units(10));
  v.notes = [note];
  venue.deposit(note);
  const vault = memory(v);
  const client = {
    prove: fakeProve,
    ledger: venue.ledger(),
    // The network accepts the withdrawal, but the answer gets lost.
    relay: async (...command: Parameters<typeof venue.relay>) => {
      await venue.relay(...command);
      throw Error("lost reply");
    },
  };
  await assert.rejects(
    withdraw(client, vault, BigInt(units(3)), contractId),
    /lost reply/,
  );
  assert.equal(vault.saves, 1);
  const { available, nullifiers } = await syncVault(
    vault.state(),
    venue.ledger(),
  );
  assert(nullifiers.has(nf(note)));
  assert.equal(total(available), BigInt(units(7)));
});
