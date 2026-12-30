import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { compact, createDealer } from "../src/dealer/dealer";
import { createDealerServer } from "../src/dealer/http";
import { FIRM_SECONDS, priceRequest, Refusal } from "../src/dealer/policy";
import type { Data, PricePoint } from "../src/market-data";
import { request, unpack } from "../src/privacy";
import {
  commitment,
  key,
  MARKET_COUNT,
  newNote,
  nf,
  now,
  parseTrade,
  random,
  tradeId,
  units,
  type Note,
  type Prove,
  type Terms,
} from "../src/protocol";
import { expiration } from "../src/ticket";
import type { State } from "../src/vault/model";
import { reservedInputs, syncVault } from "../src/vault/sync";
import { create } from "../src/vault/wallet";

const SPOT = 48_000;

function prices(time = Date.now(), spot = SPOT): Data {
  const points = [2, 1, 0].map((age): PricePoint => [
    time - age * 300_000,
    spot,
  ]);
  return { series: { BTC: points } };
}

function draft(patch: Record<number, string> = {}, expiry?: number): Terms {
  const t = [
    "0",
    "1",
    units(SPOT),
    units(0.02),
    units(5),
    units(500),
    key(random()),
    "0",
    random(),
  ];
  for (const [index, value] of Object.entries(patch)) t[+index] = value;
  const end = expiry ?? expiration(0, 1, Date.now());
  return { t, expiry: end, deadline: end - 60 };
}

// Produce the public signals the real circuit would, without the proof itself.
const prove: Prove = async (name, witness) => {
  const w = witness as unknown as Terms &
    Note & { side: number; ring: string[]; changeKey: string };
  if (name === "settle") return { p: "0".repeat(512), s: Array(30).fill("1") };
  const trade = parseTrade(w);
  const cost = BigInt(w.side ? trade.cap : trade.premium);
  const { poseidon3 } = await import("poseidon-lite");
  const change = poseidon3([
    w.changeKey,
    String((witness as Record<string, unknown>).changeSalt),
    String(BigInt(w.value) - cost),
  ]).toString();
  return {
    p: "0".repeat(512),
    s: [
      tradeId(w),
      nf({ secret: w.secret, salt: w.salt, value: w.value }),
      change,
      String(w.expiry),
      String(w.deadline),
      String(w.side),
      ...w.ring,
    ],
  };
};

function testLedger() {
  const notes = new Set<string>();
  const spent = new Set<string>();
  const status = new Map<string, 0 | 1 | 2>();
  const observed = Array<bigint>(MARKET_COUNT).fill(BigInt(units(SPOT)));
  return {
    notes,
    spent,
    status,
    source: {
      status: async (id: string) => status.get(id) ?? (0 as const),
      prices: async () => observed,
      unspent: async (id: string, nullifier: string) =>
        notes.has(id) && !spent.has(nullifier),
    },
  };
}

function fixture(saved?: State) {
  const ledger = testLedger();
  const disk: { state?: State } = { state: saved };
  const relayed: string[] = [];
  const clock = { time: now() };
  let balance = 0n;
  let faucets = 0;
  const build = () =>
    createDealer({
      account: {
        address: "dealer",
        balance: async () => balance,
        async faucet() {
          faucets++;
          balance += BigInt(units(10_000));
        },
        async deposit(note) {
          balance -= BigInt(note.value);
          ledger.notes.add(commitment(note));
        },
      },
      client: {
        prove,
        recent: async () => [...ledger.notes],
        async relay(...[method]) {
          relayed.push(method);
          throw Error("unconfirmed");
        },
        ledger: ledger.source,
      },
      sync: (state) => syncVault(state, ledger.source),
      markets: async () => prices(),
      store: {
        load: () => structuredClone(disk.state),
        save: (state) => {
          disk.state = structuredClone(state);
        },
      },
      now: () => clock.time,
      log() {},
    });
  return { ledger, disk, relayed, clock, build, faucets: () => faucets };
}

test("the dealer sets only its own premium, salt and a short deadline", () => {
  const request = draft();
  const time = Date.now();
  const quoted = priceRequest(request, prices(time), time);
  const [before, after] = [parseTrade(request), parseTrade(quoted)];
  for (const field of [
    "market",
    "put",
    "strike",
    "quantity",
    "cap",
    "buyerKey",
    "expiry",
  ] as const)
    assert.equal(after[field], before[field]);
  assert.notEqual(after.salt, before.salt);
  assert(BigInt(after.premium) > 0n);
  assert(BigInt(after.premium) < BigInt(after.cap));
  assert.equal(after.deadline, Math.floor(time / 1000) + FIRM_SECONDS);
});

test("the dealer refuses stale prices and trades outside its limits", () => {
  // Two minutes before a five-minute boundary, on a Wednesday.
  const time = Date.parse("2026-12-30T12:03:00Z");
  const soon = time / 1000 + 120;
  const later = soon + 3600;
  const saturday = Date.parse("2027-01-02T12:00:00Z") / 1000;
  const euro: Data = { series: { EUR: prices(time).series.BTC } };
  const cases: [string, Terms, Data, RegExp][] = [
    ["stale", draft({}, later), prices(time - 3_600_000), /no recent price/],
    ["missing", draft({ 0: "15" }, later), prices(time), /no recent price/],
    ["too close", draft({}, soon), prices(time), /too close/],
    ["too long", draft({}, soon + 9 * 86_400), prices(time), /up to 7 days/],
    ["closed", draft({ 0: "16" }, saturday), euro, /closed at that expiry/],
    ["cap", draft({ 5: units(1000.01) }, later), prices(time), /up to \$1000/],
    ["strike", draft({ 2: units(SPOT * 2.1) }, later), prices(time), /strike/],
    [
      "deep in the money",
      draft({ 2: units(SPOT * 1.9), 5: units(20) }, later),
      prices(time),
      /reach the payout cap/,
    ],
  ];
  for (const [name, terms, data, reason] of cases)
    assert.throws(
      () => priceRequest(terms, data, time),
      (error) => error instanceof Refusal && reason.test(error.message),
      name,
    );
  const nextExpiry = priceRequest(draft({}, soon + 300), prices(time), time);
  assert(BigInt(nextExpiry.t[4]) > 0n);
});

test("each quote reserves its own collateral, including across a restart", async () => {
  const { build, disk, faucets } = fixture();
  let dealer = build();
  const buyer = (await create(random(), true)).v;
  const ask = async () => {
    const outgoing = await request(buyer, draft());
    const reply = await dealer.quote(outgoing.code);
    const message = await unpack(outgoing.state, reply);
    assert("offer" in message);
    return message.offer;
  };
  await assert.rejects(ask(), /adding collateral/);
  await dealer.maintain();
  assert.equal(faucets(), 1);

  // Concurrent requests must not share a note.
  const offers = await Promise.all([ask(), ask(), ask()]);
  assert.equal(new Set(offers.map(({ proof }) => proof.s[1])).size, 3);
  assert(disk.state);
  assert.equal(reservedInputs(disk.state.deals).size, 3);

  dealer = build();
  offers.push(await ask(), await ask());
  assert.equal(new Set(offers.map(({ proof }) => proof.s[1])).size, 5);
  await assert.rejects(ask(), /adding collateral/);
  await assert.rejects(dealer.quote("req.not.a.code"), Refusal);
});

test("the dealer settles after expiry and backs off while it is unconfirmed", async () => {
  const { build, disk, ledger, relayed, clock } = fixture();
  const dealer = build();
  await dealer.maintain();
  const buyer = (await create(random(), true)).v;
  const outgoing = await request(buyer, draft());
  await dealer.quote(outgoing.code);
  const [deal] = disk.state!.deals;
  ledger.status.set(tradeId(deal.terms), 1);
  ledger.spent.add(nf(deal.input));
  ledger.notes.add(commitment(deal.change));

  const attempts = async (time: number) => {
    clock.time = deal.terms.expiry + time;
    await dealer.maintain();
    return relayed.filter((method) => method === "settle").length;
  };
  assert.equal(await attempts(44), 0);
  assert.equal(await attempts(45), 1);
  assert.equal(await attempts(104), 1);
  assert.equal(await attempts(105), 2);
  assert.equal(await attempts(224), 2);
  assert.equal(await attempts(225), 3);

  // The buyer settled. Recover the payout once and forget the trade.
  ledger.status.set(tradeId(deal.terms), 2);
  assert.equal(await attempts(10_000), 3);
  assert.deepEqual(disk.state!.deals, []);
  assert(!disk.state!.notes.some((n) => nf(n) === nf(deal.input)));
  const total = disk.state!.notes.reduce((sum, n) => sum + BigInt(n.value), 0n);
  assert(total >= BigInt(units(5000)));
});

test("compacting keeps live offers and drops only provably dead ones", async () => {
  const { v } = await create(random(), true);
  const time = now();
  const secret = random();
  const deal = (status: 0 | 1 | 2, deadline: number) => {
    const terms = draft({ 7: key(secret) });
    return {
      terms: { ...terms, deadline },
      side: 1 as const,
      secret,
      status,
      input: newNote(units(1000)),
      change: newNote(units(500)),
    };
  };
  const live = deal(0, time + 60);
  const closing = deal(0, time - 30);
  const dead = deal(0, time - 61);
  const open = deal(1, time - 600);
  const done = deal(2, time - 600);
  const deals = [live, closing, dead, open, done];
  const kept = compact(
    { ...v, deals, notes: [...deals.map((d) => d.input), newNote("0")] },
    time,
  );
  assert.deepEqual(kept.deals, [live, closing, open]);
  assert.deepEqual(kept.notes, [live.input, closing.input, dead.input]);
});

test("the dealer server explains refusals and hides internal failures", async (t) => {
  let time = 1000;
  const logged: unknown[][] = [];
  const server = createDealerServer(
    {
      async quote(code) {
        if (code === "refuse") throw new Refusal("Raise the cap.");
        if (code === "crash") throw Error("secret detail");
        return "offer." + code;
      },
    },
    () => time,
    (...message) => logged.push(message),
  ).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (body: string) => {
    const response = await fetch(url + "/quote", { method: "POST", body });
    return [response.status, await response.json()];
  };
  const ask = (code: string) => post(JSON.stringify({ code }));

  assert.equal((await fetch(url + "/status")).status, 200);
  assert.equal((await fetch(url + "/quote")).status, 404);
  assert.deepEqual(await ask("abc"), [200, { code: "offer.abc" }]);
  assert.deepEqual(await ask("refuse"), [409, { error: "Raise the cap." }]);
  const [status, body] = await ask("crash");
  assert.equal(status, 503);
  assert(!JSON.stringify(body).includes("secret"));
  assert.deepEqual(logged, [["Quote failed", "secret detail"]]);
  assert.equal((await post("{"))[0], 409);
  assert.equal((await post("x".repeat(13_000)))[0], 409);
  for (let i = 5; i < 30; i++) assert.equal((await ask("abc"))[0], 200);
  assert.equal((await ask("abc"))[0], 429);
  time += 60;
  assert.equal((await ask("abc"))[0], 200);
});
