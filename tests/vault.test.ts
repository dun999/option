import assert from "node:assert/strict";
import test from "node:test";
import { backup, restore } from "../src/privacy";
import {
  commitment,
  key,
  MARKET_COUNT,
  newNote,
  now,
  PRICE_LIMIT,
  random,
  units,
} from "../src/protocol";
import { isVault, type Deal } from "../src/vault/model";
import { syncVault, coveringNote } from "../src/vault/sync";
import { create } from "../src/vault/wallet";

const pass = "local test passphrase";

function deal(side: 0 | 1, expiry: number): Deal {
  const secret = random();
  const keys = [key(random()), key(random())];
  keys[side] = key(secret);
  return {
    side,
    secret,
    status: 0,
    input: newNote(units(1000)),
    change: newNote(units(side === 0 ? 900 : 500)),
    terms: {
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
    },
  };
}

test("large encrypted backups round trip and malformed snapshots are rejected", async () => {
  const session = await create(pass, true);
  session.v.links.push({ label: "Offer · BTC", code: "x".repeat(200_000) });
  session.v.deals.push(deal(1, Math.ceil(now() / 300) * 300));
  const encrypted = await backup(session);
  assert.deepEqual(await restore(pass, encrypted), session);
  await assert.rejects(
    restore(pass, encrypted + ".extra"),
    /incompatible backup/,
  );
  session.v.deals[0].terms.t.pop();
  assert(!isVault(session.v));
  await assert.rejects(
    restore(pass, await backup(session)),
    /incompatible backup/,
  );
});

test("a pending offer reserves its entire note until the deadline", async () => {
  const { v } = await create(pass, true);
  const expiry = Math.ceil(now() / 300) * 300;
  const active = deal(1, expiry + 3600);
  const expired = deal(1, expiry);
  v.notes = [active.input, expired.input, newNote("0")];
  v.deals = [active, expired];
  const checked: string[] = [];
  const result = await syncVault(v, {
    status: async () => 0,
    prices: async () => assert.fail("pending offers do not have payouts"),
    unspent: async (id) => {
      checked.push(id);
      return true;
    },
  });
  assert.deepEqual(checked, [commitment(expired.input)]);
  assert.deepEqual(result.available, [expired.input]);
  assert.deepEqual(result.state, v);
});

test("settled trades share one expiry lookup and recover each output exactly once", async () => {
  const { v } = await create(pass, true);
  const expiry = Math.floor(now() / 300) * 300;
  const buyer = deal(0, expiry),
    seller = deal(1, expiry);
  v.deals = [buyer, seller];
  v.notes = [buyer.input, seller.input, buyer.change];
  const spent = new Set([commitment(buyer.input), commitment(seller.input)]);
  const queries: number[] = [];
  const source = {
    status: async () => 2 as const,
    prices: async (time: number) => {
      queries.push(time);
      return Array<bigint>(MARKET_COUNT).fill(BigInt(units(120000)));
    },
    unspent: async (id: string) => !spent.has(id),
  };
  const synced = await syncVault(v, source);
  assert.deepEqual(queries, [expiry]);
  assert.deepEqual(
    synced.available.map((n) => n.value).sort(),
    [200, 400, 500, 900].map(units),
  );
  assert.equal(synced.state.deals[0].price, units(120000));
  assert.deepEqual(await syncVault(synced.state, source), synced);
  assert.equal(v.deals[0].status, 0);
  assert.equal(v.notes.length, 3);
});

test("a missing oracle observation or RPC failure leaves the previous snapshot intact", async () => {
  const { v } = await create(pass, true);
  v.deals = [deal(0, Math.floor(now() / 300) * 300)];
  const original = structuredClone(v);
  const source = {
    status: async () => 2 as const,
    prices: async () => Array<bigint>(MARKET_COUNT).fill(PRICE_LIMIT),
    unspent: async () => {
      throw Error("RPC offline");
    },
  };
  await assert.rejects(syncVault(v, source), /pending/);
  await assert.rejects(
    syncVault(v, { ...source, status: async () => 1 }),
    /RPC offline/,
  );
  assert.deepEqual(v, original);
});

test("selection uses the smallest single sufficient note with exact integer comparisons", () => {
  const notes = ["9007199254740993", "4", "3", "9007199254740992"].map(newNote);
  assert.equal(coveringNote(notes, "3"), notes[2]);
  assert.equal(coveringNote(notes, "9007199254740992"), notes[3]);
  assert.equal(coveringNote(notes.slice(1, 3), "5"), undefined);
});
