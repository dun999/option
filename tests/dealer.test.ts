import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { compact, createDealer, planNotes } from "../src/dealer/dealer";
import { createDealerServer } from "../src/dealer/http";
import {
  priceExit,
  priceOpening,
  Refusal,
  type Market,
} from "../src/dealer/policy";
import { isProfile, type Profile } from "../src/dealer/profile";
import { holding, type Holding } from "../src/dealer/risk";
import type { PricePoint } from "../src/market-data";
import { FIRM_SECONDS } from "../src/pricing";
import { unpack } from "../src/privacy";
import {
  commitment,
  fmt,
  key,
  newNote,
  nf,
  now,
  parseTrade,
  pot,
  random,
  STATUS,
  total,
  tradeId,
  units,
  type Note,
  type Side,
  type Terms,
  type TradeStatus,
} from "../src/protocol";
import { NoteTree } from "../src/tree";
import { acceptBid, askToLeave } from "../src/vault/exits";
import type { Deal, State } from "../src/vault/model";
import { covering, InsufficientFunds } from "../src/vault/notes";
import type { Relay } from "../src/vault/relay-client";
import { reservedInputs, syncVault } from "../src/vault/sync";
import { askToOpen, openPosition, prepareOpening } from "../src/vault/trades";
import { create } from "../src/vault/wallet";
import dealers from "../dealers.json";
import { createSimulation, fakeProve } from "./simulation";

const SPOT = 48_000;
const profile: Profile = {
  name: "Harbor",
  port: 1,
  spread: 0.1,
  riskAversion: 0.35,
  maxCap: 1000,
  maxDays: 14,
  maxLossPerMarket: 3000,
};
const nobody = () => [];

function marketAt(time = Date.now(), patch: Partial<Market> = {}): Market {
  const BTC = [2, 1, 0].map((age): PricePoint => [time - age * 300_000, SPOT]);
  return {
    data: {
      series: { BTC },
      volatility: { BTC: { recent: 0.5, typical: 0.6 } },
    },
    live: { BTC: SPOT },
    time,
    ...patch,
  };
}

const inAnHour = () => Math.ceil((now() + 3600) / 300) * 300;
function draft(patch: Record<number, string> = {}, expiry = inAnHour()): Terms {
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
  return { t, expiry, deadline: expiry - 60 };
}

test("the dealer sets only its own premium, salt and a short deadline", () => {
  const asked = draft();
  const market = marketAt();
  const quoted = priceOpening(profile, nobody, asked, 0, market);
  const [before, after] = [parseTrade(asked), parseTrade(quoted)];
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
  assert.equal(after.deadline, Math.floor(market.time / 1000) + FIRM_SECONDS);
});

test("a dealer sells above fair value, buys below it, and prices its own risk", () => {
  const premium = (book: Holding[], side: Side, dealer = profile) =>
    fmt(priceOpening(dealer, () => book, draft(), side, marketAt()).t[4]);
  const ask = premium([], 0);
  const bid = premium([], 1);
  assert(ask > bid && bid > 0, `${ask} ${bid}`);

  // The more of this put the dealer has written, the more another one costs.
  // Buying one back removes risk, so the dealer pays more for it.
  const short = (count: number) =>
    Array<Holding>(count).fill(holding(draft({ 3: units(1) }), 1));
  const some = short(1);
  assert(premium(some, 0) > ask);
  assert(premium(short(3), 0) > premium(some, 0));
  assert(premium(some, 1) > bid);
  // Even then the two prices never cross.
  assert(premium(some, 0) > premium(some, 1));

  const fearless = { ...profile, riskAversion: 0 };
  assert.equal(premium(some, 0, fearless), premium([], 0, fearless));

  assert.throws(() => premium(short(9), 0), /reached its limit for BTC/);
  // The limit must not stop a trade that reduces the position.
  assert(premium(short(9), 1) > bid);
});

test("leaving a position pays its value less the dealer's margin", () => {
  const terms = { ...draft({ 2: units(SPOT + 5000), 4: units(60) }) };
  const exit = (side: Side, book: Holding[] = []) =>
    fmt(priceExit(profile, () => book, terms, side, marketAt()).amount);
  // The put is $100 in the money, and the trade holds the cap and the premium.
  const [buyer, seller] = [exit(0), exit(1)];
  assert(buyer > 97 && buyer < 100, String(buyer));
  assert(seller > 456 && seller < 460, String(seller));
  assert(buyer + seller < fmt(pot(terms)));

  // A dealer who is short this option gains by buying it back.
  assert(exit(0, [holding(terms, 1)]) > buyer);

  const worthless = draft({ 2: units(SPOT / 1.9) });
  assert.throws(
    () => priceExit(profile, nobody, worthless, 0, marketAt()),
    /less than a cent/,
  );
});

test("the dealer refuses bad prices and trades outside its limits", () => {
  // Two minutes before a five-minute boundary, on a Wednesday.
  const time = Date.parse("2026-12-30T12:03:00Z");
  const soon = time / 1000 + 120;
  const later = soon + 3600;
  const saturday = Date.parse("2027-01-02T12:00:00Z") / 1000;
  const market = marketAt(time);
  const stale = { ...marketAt(time - 3_600_000), time };
  const noVolatility = { ...market, data: { series: market.data.series } };
  const euro: Market = {
    data: {
      series: {
        EUR: market.data.series.BTC.map(([at]): PricePoint => [at, 1.1]),
      },
      volatility: { EUR: { recent: 0.05, typical: 0.05 } },
    },
    live: {},
    time,
  };
  const cases: [string, Terms, Market, RegExp][] = [
    ["stale", draft({}, later), stale, /no recent price/],
    ["missing", draft({ 0: "15" }, later), market, /no recent price/],
    ["unknown risk", draft({}, later), noVolatility, /no volatility/],
    ["too close", draft({}, soon), market, /too close/],
    ["too long", draft({}, soon + 15 * 86_400), market, /up to 14 days/],
    [
      "closed",
      draft({ 0: "16", 2: units(1.1) }, saturday),
      euro,
      /closed at that expiry/,
    ],
    ["cap", draft({ 5: units(1000.01) }, later), market, /up to \$1000/],
    ["strike", draft({ 2: units(SPOT * 2.1) }, later), market, /strike/],
    [
      "deep in the money",
      draft({ 2: units(SPOT * 1.9), 5: units(20) }, later),
      market,
      /reach the payout cap/,
    ],
    [
      "a live price far from the oracle's",
      draft({}, later),
      { ...market, live: { BTC: SPOT * 1.03 } },
      /moving too fast/,
    ],
  ];
  for (const [name, terms, data, reason] of cases)
    assert.throws(
      () => priceOpening(profile, nobody, terms, 0, data),
      (error) => error instanceof Refusal && reason.test(error.message),
      name,
    );
  // The dealer always charges something, and never pays for nothing.
  const worthless = draft({ 2: units(SPOT / 1.9), 3: units(0.0001) }, later);
  const sold = priceOpening(profile, nobody, worthless, 0, market);
  assert.equal(sold.t[4], units(0.01));
  assert.throws(
    () => priceOpening(profile, nobody, worthless, 1, market),
    /less than a cent/,
  );
  const next = priceOpening(profile, nobody, draft({}, soon + 300), 0, market);
  assert(BigInt(next.t[4]) > 0n);
});

test("an older oracle price costs more, because the market may have moved", () => {
  const time = Date.now();
  const premium = (age: number, live: Record<string, number>) => {
    const { data } = marketAt(time - age);
    const quoted = priceOpening(profile, nobody, draft(), 0, {
      data,
      live,
      time,
    });
    return fmt(quoted.t[4]);
  };
  assert(premium(600_000, {}) > premium(60_000, {}));
  assert(premium(60_000, {}) > premium(60_000, { BTC: SPOT }));
  assert.equal(premium(600_000, { BTC: SPOT }), premium(60_000, { BTC: SPOT }));
});

// A dealer and its disk on a simulated venue.
function fixture(
  venue = createSimulation({ now }),
  clock = { time: now() },
  relay: Relay = venue.relay,
  own = profile,
) {
  const disk: { state?: State } = {};
  let balance = BigInt(units(13_000));
  const logs: unknown[][] = [];
  const build = () =>
    createDealer({
      profile: own,
      account: {
        address: "dealer",
        balance: async () => balance,
        async deposit(note) {
          balance -= BigInt(note.value);
          venue.deposit(note);
        },
      },
      client: { prove: fakeProve, relay, ledger: venue.ledger() },
      market: async () => marketAt(clock.time * 1000),
      store: {
        load: () => structuredClone(disk.state),
        save: (state) => {
          disk.state = structuredClone(state);
        },
      },
      now: () => clock.time,
      log: (...message) => logs.push(message),
    });
  return { venue, disk, clock, logs, build };
}
type Dealer = ReturnType<typeof createDealer>;

async function customer(venue: ReturnType<typeof createSimulation>) {
  let state = (await create(random(), "Local")).v;
  const note = newNote(units(5000));
  state.notes.push(note);
  venue.deposit(note);
  const client = {
    prove: fakeProve,
    relay: venue.relay,
    ledger: venue.ledger(),
  };
  const sync = async () => {
    const synced = await syncVault(state, client.ledger);
    state = synced.state;
    return synced;
  };
  const choose = async (minimum: string) => {
    const { available, tree } = await sync();
    const notes = covering(available, BigInt(minimum), tree);
    if (!notes) throw new InsufficientFunds(BigInt(minimum));
    return { notes, tree };
  };
  const ask = async (dealer: Dealer, side: Side = 0, terms = draft()) => {
    const outgoing = await askToOpen(state, terms, side);
    ({ state } = outgoing);
    const message = await unpack(state, await dealer.quote(outgoing.code));
    assert("reply" in message && message.reply.kind === "open");
    return message.reply;
  };
  return {
    ask,
    sync,
    deals: () => state.deals,
    dollars: async () => total((await sync()).available),
    async open(dealer: Dealer, side: Side = 0, terms?: Terms) {
      const offer = await ask(dealer, side, terms);
      const deal = await prepareOpening(client, state, offer, choose);
      state = { ...state, deals: [deal, ...state.deals] };
      state = await openPosition(client, state, deal);
      await sync();
      return deal;
    },
    async bid(dealer: Dealer, deal: Deal) {
      const outgoing = await askToLeave(state, deal);
      ({ state } = outgoing);
      const message = await unpack(state, await dealer.quote(outgoing.code));
      assert("reply" in message && message.reply.kind === "exit");
      return { id: message.id, bid: message.reply };
    },
    async leave(dealer: Dealer, deal: Deal) {
      const { id, bid } = await this.bid(dealer, deal);
      const accepted = await acceptBid(client, state, id, bid);
      ({ state } = accepted);
      await venue.relay(...accepted.command);
      await sync();
      return bid;
    },
  };
}

const settleIn = async (dealer: Dealer, rounds = 5) => {
  for (let i = 0; i < rounds; i++) await dealer.maintain();
};

test("each quote reserves its own collateral, including across a restart", async () => {
  const { venue, build, disk } = fixture();
  const buyer = await customer(venue);
  let dealer = build();
  await assert.rejects(buyer.ask(dealer), /money is in use/);
  assert(!dealer.ready());
  await settleIn(dealer);
  assert(dealer.ready());
  assert(disk.state!.notes.length >= 4, "the deposit was split");

  // Concurrent requests must not share a note.
  const offers = await Promise.all([1, 2, 3].map(() => buyer.ask(dealer)));
  const spent = (list: typeof offers) =>
    new Set(list.flatMap(({ proof }) => proof.s.slice(1, 3))).size;
  assert.equal(spent(offers), 6);
  assert.equal(reservedInputs(disk.state!.deals).size, 3);

  dealer = build();
  offers.push(await buyer.ask(dealer));
  assert.equal(spent(offers), 8);
  await assert.rejects(buyer.ask(dealer), /money is in use/);
  await assert.rejects(dealer.quote("req.not.a.code"), Refusal);

  // Two minutes later nobody can use those offers, and the money is free.
  const { state } = disk;
  const later = fixture(venue, { time: now() + 400 });
  later.disk.state = state;
  dealer = later.build();
  await dealer.maintain();
  assert.equal(reservedInputs(later.disk.state!.deals).size, 0);
  assert(await buyer.ask(dealer));
});

test("a customer can trade both ways, leave early, and take the best of two dealers", async () => {
  const venue = createSimulation({ now });
  const [harbor, meridian] = dealers.map((own) => {
    assert(isProfile(own));
    return fixture(venue, { time: now() }, venue.relay, own);
  });
  const [first, second] = [harbor.build(), meridian.build()];
  await Promise.all([settleIn(first, 6), settleIn(second, 6)]);
  const trader = await customer(venue);

  for (const side of [0, 1] as const) {
    const before = await trader.dollars();
    const deal = await trader.open(first, side);
    await settleIn(first, 1);
    // The dealer who holds the other side closes the trade. The other dealer
    // can only take over the position.
    const quotes = await Promise.all([
      trader.bid(first, deal),
      trader.bid(second, deal),
    ]);
    assert.deepEqual(
      quotes.map(({ bid }) => Boolean(bid.buyer)),
      [false, true],
    );
    const { price } = await trader.leave(side ? second : first, deal);
    const [closed] = trader.deals();
    assert.equal(closed.status, side ? STATUS.transferred : STATUS.closed);
    assert.equal(closed.received, price);
    // A round trip costs a little, and never makes money for the trader.
    const cost = fmt(before - (await trader.dollars()));
    assert(cost > 0 && cost < 30, String(cost));
  }

  await settleIn(first, 1);
  await settleIn(second, 1);
  const held = (disk: { state?: State }) =>
    disk.state!.deals.filter((deal) => deal.status === STATUS.open);
  assert.equal(held(harbor.disk).length, 1);
  assert.equal(held(meridian.disk).length, 1);
  assert.equal(
    tradeId(held(harbor.disk)[0].terms),
    tradeId(held(meridian.disk)[0].terms),
  );
});

test("the dealer settles after expiry and backs off while it is unconfirmed", async () => {
  const venue = createSimulation({ now: () => clock.time });
  const clock = { time: now() };
  let settlements = 0;
  const { build, disk } = fixture(venue, clock, async (...command) => {
    if (command[0] !== "settle") return venue.relay(...command);
    settlements++;
    throw Error("unconfirmed");
  });
  const dealer = build();
  await settleIn(dealer);
  const buyer = await customer(venue);
  const { terms } = await buyer.open(dealer);

  const attempts = async (time: number) => {
    clock.time = terms.expiry + time;
    await dealer.maintain();
    return settlements;
  };
  clock.time = terms.expiry;
  venue.setPrice(0, units(SPOT));
  await venue.relay("sample", terms.expiry);
  assert.equal(await attempts(44), 0);
  assert.equal(await attempts(45), 1);
  assert.equal(await attempts(104), 1);
  assert.equal(await attempts(105), 2);
  assert.equal(await attempts(224), 2);
  assert.equal(await attempts(225), 3);

  // The buyer settled. Recover the payout once and forget the trade.
  const prices = venue.prices.get(terms.expiry)!.map(String);
  const { p, s } = await fakeProve("settle", { ...terms, prices });
  await venue.relay("settle", { p, s: s.slice(0, 4) });
  assert.equal(await attempts(10_000), 3);
  assert.deepEqual(disk.state!.deals, []);
  const money = total(disk.state!.notes);
  assert.equal(money, BigInt(units(13_000)) + BigInt(terms.t[4]));
});

test("compacting keeps live offers and drops only provably dead ones", async () => {
  const { v } = await create(random(), "Local");
  const time = now();
  const deal = (status: TradeStatus, until: number): Deal => {
    const secret = random();
    return {
      terms: { ...draft({ 7: key(secret) }), deadline: until },
      side: 1,
      secret,
      status,
      inputs: [newNote(units(1000))],
      change: newNote(units(500)),
      until,
      exits: [
        { until: time - 61, note: newNote("1") },
        { until: time - 30, note: newNote("2") },
      ],
    };
  };
  const live = deal(STATUS.unknown, time + 60);
  const closing = deal(STATUS.unknown, time - 30);
  const dead = deal(STATUS.unknown, time - 61);
  const open = deal(STATUS.open, time - 600);
  const done = [STATUS.settled, STATUS.closed, STATUS.transferred].map(
    (status) => deal(status, time - 600),
  );
  const deals = [live, closing, dead, open, ...done];
  const inputs = deals.flatMap((deal) => deal.inputs);
  const kept = compact(
    { ...v, deals, notes: [...inputs, newNote("0")] },
    new Set([open, ...done].flatMap((deal) => deal.inputs).map(nf)),
    time,
  );
  assert.deepEqual(
    kept.deals.map(({ secret }) => secret),
    [live, closing, open].map(({ secret }) => secret),
  );
  assert(kept.deals.every(({ exits }) => exits.length === 1));
  assert.deepEqual(
    kept.notes,
    [live, closing, dead].flatMap((deal) => deal.inputs),
  );
});

test("the dealer splits large notes and joins small ones", () => {
  const plan = (...values: number[]) => {
    const notes: Note[] = values.map((value) => newNote(units(value)));
    const tree = new NoteTree(notes.map(commitment));
    const result = planNotes(notes, tree, BigInt(units(1000)));
    return (
      result && [
        result.notes.map(({ value }) => fmt(value)),
        result.values.map(fmt),
      ]
    );
  };
  assert.deepEqual(plan(13_000), [[13_000], [6500, 6500]]);
  assert.deepEqual(plan(1500, 900, 300, 200), [
    [900, 300],
    [1200, 0],
  ]);
  assert.equal(plan(1000, 1000, 1000, 1000, 5), undefined);
  assert.equal(plan(1500, 700), undefined);
  assert.equal(plan(), undefined);
});

test("dealers.json is valid and bad profiles are refused", () => {
  assert(dealers.every(isProfile));
  for (const patch of [
    { spread: 1 },
    { name: "../x" },
    { maxDays: 40 },
    { port: 0 },
    { maxCap: "1000" },
  ])
    assert(!isProfile({ ...profile, ...patch }));
});

test("the dealer server explains refusals and hides internal failures", async (t) => {
  let time = 1000;
  const logged: unknown[][] = [];
  const server = createDealerServer(
    {
      ready: () => true,
      async quote(code) {
        if (code === "refuse") throw new Refusal("Raise the cap.");
        if (code === "crash") throw Error("secret detail");
        return "rep." + code;
      },
    },
    profile,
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

  const { name, maxCap, maxDays } = profile;
  assert.deepEqual(await (await fetch(url + "/status")).json(), {
    name,
    maxCap,
    maxDays,
    ready: true,
  });
  assert.equal((await fetch(url + "/quote")).status, 404);
  assert.deepEqual(await ask("abc"), [200, { code: "rep.abc" }]);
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
