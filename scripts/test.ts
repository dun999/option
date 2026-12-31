import { strict as assert } from "node:assert";
import { Keypair } from "@stellar/stellar-sdk";
import { recipientContext } from "../src/chain";
import {
  fmt,
  key,
  newNote,
  now,
  outcome,
  pot,
  random,
  stake,
  STATUS,
  total,
  tradeId,
  units,
  type Prove,
  type Terms,
} from "../src/protocol";
import { backup, restore, unpack } from "../src/privacy";
import { prove as realProve } from "../src/server/prover";
import {
  acceptBid,
  askToLeave,
  bidToClose,
  bidToTakeOver,
} from "../src/vault/exits";
import type { Bid, Deal, Offer, Request, State } from "../src/vault/model";
import { gather, withdraw, type Client } from "../src/vault/notes";
import { syncVault } from "../src/vault/sync";
import {
  askToOpen,
  openPosition,
  prepareOpening,
  quoteOpening,
} from "../src/vault/trades";
import { create } from "../src/vault/wallet";
import { createSimulation } from "../tests/simulation";
import { verifyProof } from "../tests/verify";

// Whole trades with real proofs. The ledger is simulated, and checks every
// proof with the same verification keys as the contract.
const PENDING = "18446744073709551615";
let proofs = 0;
let elapsed = 0;

const prove: Prove = async (name, witness) => {
  const before = Date.now();
  const proof = await realProve(name, witness);
  elapsed += Date.now() - before;
  proofs++;
  // Verification also covers the oracle prices, which the contract appends.
  assert(await verifyProof(name, proof));
  const altered = [...proof.s];
  altered[altered.length - 1] = String(BigInt(altered.at(-1)!) + 1n);
  assert(!(await verifyProof(name, { ...proof, s: altered })));
  return proof;
};

async function run() {
  let time = now();
  const simulation = createSimulation({ now: () => time, verify: verifyProof });
  const client: Client = {
    prove,
    relay: simulation.relay,
    ledger: simulation.ledger(),
  };

  // One vault per person, as the browser keeps it.
  async function trader(dollars: number) {
    const session = await create(random(), "Local");
    let state: State = session.v;
    const note = newNote(units(dollars));
    state = { ...state, notes: [note] };
    simulation.deposit(note);
    const vault = {
      state: () => state,
      addNotes: async (notes: State["notes"]) => {
        state = { ...state, notes: [...state.notes, ...notes] };
      },
    };
    return {
      session,
      vault,
      get state() {
        return state;
      },
      set state(next: State) {
        state = next;
      },
      choose: (minimum: string) => gather(client, vault, BigInt(minimum)),
      async sync() {
        const synced = await syncVault(state, client.ledger);
        state = synced.state;
        return fmt(total(synced.available));
      },
      async deal() {
        await this.sync();
        return state.deals[0];
      },
    };
  }
  type Trader = Awaited<ReturnType<typeof trader>>;

  const draft = (put: boolean, patch: Record<number, string> = {}): Terms => {
    const expiry = Math.ceil((time + 5000) / 300) * 300;
    const t = [
      "0",
      put ? "1" : "0",
      units(100_000),
      units(0.01),
      units(100),
      units(500),
      "0",
      "0",
      random(),
    ];
    for (const [index, value] of Object.entries(patch)) t[+index] = value;
    return { t, expiry, deadline: time + 1000 };
  };
  const read = async (who: Trader, code: string) => {
    const message = await unpack(who.state, code);
    assert("request" in message);
    return message.request;
  };
  async function open(
    asker: Trader,
    answerer: Trader,
    terms: Terms,
    side: 0 | 1,
  ) {
    const asked = await askToOpen(asker.state, terms, side);
    asker.state = asked.state;
    const request: Request = await read(answerer, asked.code);
    const quoted = await quoteOpening(
      client,
      answerer.state,
      request,
      request.terms,
      answerer.choose,
    );
    answerer.state = quoted.state;
    await assert.rejects(unpack(answerer.state, quoted.code));
    await assert.rejects(unpack(asker.state, quoted.code.slice(0, -3) + "x"));
    const reply = await unpack(asker.state, quoted.code);
    assert("reply" in reply && reply.reply.kind === "open");
    const offer: Offer = reply.reply;
    const deal = await prepareOpening(client, asker.state, offer, asker.choose);
    asker.state = { ...asker.state, deals: [deal, ...asker.state.deals] };
    asker.state = await openPosition(client, asker.state, deal);
    return offer.terms;
  }
  async function leave(
    holder: Trader,
    bidder: Trader,
    deal: Deal,
    price: string,
    closes: boolean,
  ) {
    const asked = await askToLeave(holder.state, deal);
    holder.state = asked.state;
    const request = await read(bidder, asked.code);
    await bidder.sync();
    const until = time + 600;
    const answer = closes
      ? await bidToClose(client, bidder.state, request, price, until)
      : await bidToTakeOver(
          client,
          bidder.state,
          request,
          price,
          until,
          bidder.choose,
        );
    bidder.state = answer.state;
    const reply = await unpack(holder.state, answer.code);
    assert("reply" in reply && reply.reply.kind === "exit");
    const bid: Bid = reply.reply;
    const accepted = await acceptBid(client, holder.state, reply.id, bid);
    holder.state = accepted.state;
    await simulation.relay(...accepted.command);
  }
  async function settleAt(terms: Terms, price: string) {
    time = Math.max(time, terms.expiry);
    simulation.setPrice(0, price);
    await simulation.relay("sample", terms.expiry);
    const prices = (await simulation.source.prices(terms.expiry)).map(String);
    const { s, p } = await prove("settle", { ...terms, prices });
    await simulation.relay("settle", { p, s: s.slice(0, 4) });
  }

  // Three people: a call bought, a put sold, an exit each way and settlements.
  const [alice, bob, carol] = await Promise.all([
    trader(1000),
    trader(3000),
    trader(1000),
  ]);
  const call = await open(alice, bob, draft(false), 0);
  assert.equal(await alice.sync(), 900);
  assert.equal(await bob.sync(), 2500);
  assert.equal((await alice.deal()).status, STATUS.open);

  // Carol buys the call from Alice, and Bob never has to agree.
  await leave(alice, carol, await alice.deal(), units(120), false);
  assert.equal(await alice.sync(), 1020);
  assert.equal(await carol.sync(), 880);
  assert.equal((await alice.deal()).status, STATUS.transferred);
  const sold = (await carol.deal()).terms;
  assert.notEqual(tradeId(sold), tradeId(call));
  // $0.01 of BTC per dollar: $130,000 pays $300 on a $100,000 strike.
  await settleAt(sold, units(130_000));
  assert.equal(await carol.sync(), 1180);
  assert.equal(await bob.sync(), 2800);

  // Alice sells a put, then both agree to end it early.
  await open(alice, bob, draft(true), 1);
  assert.equal(await alice.sync(), 520);
  await leave(alice, bob, await alice.deal(), units(450), true);
  assert.equal(await alice.sync(), 970);
  assert.equal(await bob.sync(), 2850);
  assert.equal((await bob.deal()).status, STATUS.closed);

  // Payouts at the edges of both directions, and a refund without a price.
  for (const [put, price, buyerGets] of [
    [false, 100_000, 0],
    [false, 1_000_000, 500],
    [true, 87_500, 125],
    [true, 0, 100],
  ] as const) {
    const before = [await alice.sync(), await bob.sync()];
    const terms = await open(alice, bob, draft(put), 0);
    await settleAt(terms, units(price));
    assert.equal(await alice.sync(), before[0] - 100 + buyerGets);
    assert.equal(await bob.sync(), before[1] + 100 - buyerGets);
  }

  // Money leaves to a chosen address, and the proof fits no other.
  const [mine, other] = [Keypair.random(), Keypair.random()].map((pair) =>
    pair.publicKey(),
  );
  const held = await alice.sync();
  await withdraw(client, alice.vault, BigInt(units(40)), mine);
  assert.equal(await alice.sync(), held - 40);
  assert.deepEqual(simulation.paid, [{ to: mine, amount: 40_000_000n }]);
  assert.notDeepEqual(
    await recipientContext(mine),
    await recipientContext(other),
  );

  // Payout arithmetic across both directions, strikes and caps.
  for (let i = 0; i < 500; i++) {
    const terms = draft(i % 2 === 1);
    const price = units(Math.floor(i / 2) * 800);
    const [buyer, seller] = [0, 1].map((side) =>
      BigInt(outcome(terms, price, side)),
    );
    assert(buyer <= BigInt(stake(terms, 1)) || price === "0");
    assert.equal(buyer + seller, pot(terms));
  }
  assert.throws(() => outcome(draft(false), PENDING, 0), /pending/);

  // A backup holds everything and reveals nothing.
  const { pass } = alice.session;
  const raw = await backup({ v: alice.state, pass });
  assert(!raw.includes(alice.state.wallet!));
  await assert.rejects(restore("wrong", raw));
  const recovered = await restore(pass, raw);
  assert.deepEqual(recovered.v, alice.state);
  assert.equal(
    key(recovered.v.deals[0].secret),
    recovered.v.deals[0].terms.t[6],
  );

  console.log(
    `PASS – ${proofs} real proofs and as many altered ones: openings both ways, a sale, an early close, settlements, a refund, a withdrawal and a backup.`,
    elapsed,
    "ms proving",
  );
}
run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
