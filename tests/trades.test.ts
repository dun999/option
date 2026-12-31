import assert from "node:assert/strict";
import test from "node:test";
import { unpack } from "../src/privacy";
import {
  newNote,
  now,
  other,
  pot,
  random,
  stake,
  STATUS,
  total,
  tradeId,
  units,
  type Side,
  type Terms,
} from "../src/protocol";
import {
  acceptBid,
  askToLeave,
  bidToClose,
  bidToTakeOver,
} from "../src/vault/exits";
import type { Bid, Deal, Offer, Request, State } from "../src/vault/model";
import { covering, InsufficientFunds } from "../src/vault/notes";
import { syncVault } from "../src/vault/sync";
import {
  askToOpen,
  openPosition,
  prepareOpening,
  quoteOpening,
  settlePosition,
} from "../src/vault/trades";
import { create } from "../src/vault/wallet";
import { createSimulation, fakeProve } from "./simulation";

const START = 1000;

// A trader with a funded vault, driving the same steps as the browser.
async function trader(venue: ReturnType<typeof createSimulation>) {
  let state: State = (await create(random(), "Local")).v;
  const note = newNote(units(START));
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
  return {
    client,
    sync,
    choose,
    get state() {
      return state;
    },
    set state(next) {
      state = next;
    },
    dollars: async () => total((await sync()).available),
    async read(code: string) {
      return unpack(state, code);
    },
    async readRequest(code: string): Promise<Request> {
      const message = await unpack(state, code);
      assert("request" in message);
      return message.request;
    },
    async leave(deal: Deal, answer: (asked: Request) => Promise<string>) {
      const outgoing = await askToLeave(state, deal);
      state = outgoing.state;
      const code = await answer(await this.readRequest(outgoing.code));
      const message = await unpack(state, code);
      assert("reply" in message && message.reply.kind === "exit");
      return { id: message.id, bid: message.reply };
    },
    async accept(id: string, bid: Bid) {
      const accepted = await acceptBid(client, state, id, bid);
      state = accepted.state;
      await venue.relay(...accepted.command);
      await sync();
    },
  };
}
type Trader = Awaited<ReturnType<typeof trader>>;

function draft(expiry: number): Terms {
  return {
    t: [
      "0",
      "0",
      units(50_000),
      units(0.01),
      units(20),
      units(100),
      "0",
      "0",
      random(),
    ],
    expiry,
    deadline: now() + 300,
  };
}
const nextExpiry = () => Math.ceil((now() + 600) / 300) * 300;

async function open(asker: Trader, maker: Trader, side: Side, terms: Terms) {
  const outgoing = await askToOpen(asker.state, terms, side);
  asker.state = outgoing.state;
  const asked = await maker.readRequest(outgoing.code);
  assert.equal(asked.side, side);
  const quoted = await quoteOpening(
    maker.client,
    maker.state,
    asked,
    asked.terms,
    maker.choose,
  );
  maker.state = quoted.state;
  const message = await asker.read(quoted.code);
  assert("reply" in message && message.reply.kind === "open");
  const deal = await prepareOpening(
    asker.client,
    asker.state,
    message.reply,
    asker.choose,
  );
  asker.state = { ...asker.state, deals: [deal, ...asker.state.deals] };
  asker.state = await openPosition(asker.client, asker.state, deal);
  await Promise.all([asker.sync(), maker.sync()]);
  return { offer: message.reply, code: quoted.code };
}

test("either side can ask, and both sides see the trade open and settle", async () => {
  for (const side of [0, 1] as const) {
    let time = now();
    const venue = createSimulation({ now: () => time });
    const [asker, maker] = await Promise.all([trader(venue), trader(venue)]);
    const { offer } = await open(asker, maker, side, draft(nextExpiry()));
    const { terms } = offer;
    for (const [who, held] of [
      [asker, side],
      [maker, other(side)],
    ] as const) {
      assert.equal(who.state.deals[0].status, STATUS.open);
      assert.equal(
        await who.dollars(),
        BigInt(units(START)) - BigInt(stake(terms, held)),
      );
    }
    // Opening twice would need the same notes.
    await assert.rejects(
      prepareOpening(asker.client, asker.state, offer, asker.choose),
      /Already saved/,
    );

    time = terms.expiry;
    venue.setPrice(0, units(53_000));
    await settlePosition(maker.client, maker.state.deals[0]);
    const values = [await asker.dollars(), await maker.dollars()];
    assert.equal(values[0] + values[1], BigInt(units(2 * START)));
    const buyer = side === 0 ? 0 : 1;
    // $30 of payout for a $20 premium.
    assert.equal(values[buyer], BigInt(units(START + 10)));
  }
});

test("an offer or request that was changed or sent elsewhere is refused", async () => {
  const venue = createSimulation({ now });
  const [asker, maker, stranger] = await Promise.all([
    trader(venue),
    trader(venue),
    trader(venue),
  ]);
  const { offer, code } = await open(asker, maker, 0, draft(nextExpiry()));
  await assert.rejects(stranger.read(code), /a request from this vault/);
  await assert.rejects(asker.read(code.slice(0, -4) + "AAAA"));
  await assert.rejects(asker.read("req.a.b"), /whole request/);
  await assert.rejects(asker.read("hello"), /whole request/);
  const wrong: Offer = { ...offer, side: 1 };
  await assert.rejects(
    prepareOpening(stranger.client, stranger.state, wrong, stranger.choose),
    /another vault/,
  );
});

test("the two traders can close early at an agreed price", async () => {
  for (const side of [0, 1] as const) {
    const venue = createSimulation({ now });
    const [asker, maker] = await Promise.all([trader(venue), trader(venue)]);
    const { offer } = await open(asker, maker, side, draft(nextExpiry()));
    const price = units(35);
    const { id, bid } = await asker.leave(asker.state.deals[0], (asked) =>
      bidToClose(maker.client, maker.state, asked, price, now() + 60).then(
        (answer) => ((maker.state = answer.state), answer.code),
      ),
    );
    assert.equal(bid.price, price);
    await asker.accept(id, bid);
    await maker.sync();
    for (const [who, received] of [
      [asker, BigInt(price)],
      [maker, pot(offer.terms) - BigInt(price)],
    ] as const) {
      const [deal] = who.state.deals;
      assert.equal(deal.status, STATUS.closed);
      assert.equal(deal.received, String(received));
      assert.equal(
        await who.dollars(),
        BigInt(units(START)) - BigInt(stake(offer.terms, deal.side)) + received,
      );
    }
    await assert.rejects(asker.accept(id, bid), /no longer open/);
  }
});

test("a position can change hands on both sides and still settles correctly", async () => {
  let time = now();
  const venue = createSimulation({ now: () => time });
  const [first, maker, second, third] = await Promise.all(
    Array.from({ length: 4 }, () => trader(venue)),
  );
  const { offer } = await open(first, maker, 0, draft(nextExpiry()));

  const sell = async (from: Trader, to: Trader, price: string) => {
    const deal = from.state.deals.find((d) => d.status === STATUS.open)!;
    const { id, bid } = await from.leave(deal, (asked) =>
      bidToTakeOver(
        to.client,
        to.state,
        asked,
        price,
        now() + 60,
        to.choose,
      ).then((answer) => ((to.state = answer.state), answer.code)),
    );
    // The buyer's money is set aside while the bid stands.
    assert.equal(await to.dollars(), 0n);
    await from.accept(id, bid);
    await to.sync();
    return deal.side;
  };

  assert.equal(await sell(first, second, units(25)), 0);
  assert.equal(first.state.deals[0].status, STATUS.transferred);
  assert.equal(first.state.deals[0].received, units(25));
  assert.equal(await first.dollars(), BigInt(units(START - 20 + 25)));
  assert.equal(await second.dollars(), BigInt(units(START - 25)));

  // The seller has not looked in the meantime, and now leaves as well.
  await maker.sync();
  assert.notEqual(tradeId(maker.state.deals[0].terms), tradeId(offer.terms));
  assert.equal(maker.state.deals[0].status, STATUS.open);
  assert.equal(await sell(maker, third, units(90)), 1);

  // The new holders find each other's keys on the ledger.
  await second.sync();
  assert.equal(
    tradeId(second.state.deals[0].terms),
    tradeId(third.state.deals[0].terms),
  );
  time = offer.terms.expiry;
  venue.setPrice(0, units(54_000));
  await settlePosition(second.client, second.state.deals[0]);
  assert.equal(await second.dollars(), BigInt(units(START - 25 + 40)));
  assert.equal(await third.dollars(), BigInt(units(START - 90 + 80)));
  const everyone = await Promise.all(
    [first, maker, second, third].map((who) => who.dollars()),
  );
  assert.equal(
    everyone.reduce((sum, value) => sum + value),
    BigInt(units(4 * START)),
  );
});

test("a bid that pays less than it says, or for another position, is refused", async () => {
  const venue = createSimulation({ now });
  const [holder, maker, outsider] = await Promise.all([
    trader(venue),
    trader(venue),
    trader(venue),
  ]);
  await open(holder, maker, 0, draft(nextExpiry()));
  const [deal] = holder.state.deals;
  const lying = { ...outsider.client, prove: fakeProve };

  // Pay $1 while claiming to pay $30.
  await assert.rejects(
    holder.leave(deal, async (asked) => {
      const { reply } = await import("../src/privacy");
      const honest = await bidToTakeOver(
        lying,
        outsider.state,
        asked,
        units(1),
        now() + 60,
        outsider.choose,
      );
      const message = await holder.read(honest.code);
      assert("reply" in message);
      return reply(asked, { ...message.reply, price: units(30) } as Bid);
    }),
    /bid has expired or is for another/,
  );
  // An expired bid, and one for more than the trade holds.
  await assert.rejects(
    holder.leave(
      deal,
      async (asked) =>
        (await bidToClose(maker.client, maker.state, asked, units(30), now()))
          .code,
    ),
    /expired/,
  );
  await assert.rejects(
    holder.leave(
      deal,
      async (asked) =>
        (
          await bidToClose(
            maker.client,
            maker.state,
            asked,
            units(120),
            now() + 9,
          )
        ).code,
    ),
    /below everything/,
  );
  // Somebody without the other side cannot agree to close.
  await assert.rejects(
    holder.leave(
      deal,
      async (asked) =>
        (
          await bidToClose(
            outsider.client,
            outsider.state,
            asked,
            units(30),
            now() + 60,
          )
        ).code,
    ),
    /other side/,
  );
});
