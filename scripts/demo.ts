import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { calls, prepare, submit } from "../src/chain";
import { ContractError } from "../src/contract-errors";
import { contractId, network } from "../src/network";
import { unpack } from "../src/privacy";
import {
  fmt,
  MARKET_COUNT,
  newNote,
  now,
  parseTrade,
  pot,
  PRICE_LIMIT,
  PRICE_WINDOW_SECONDS,
  random,
  settle,
  STATUS,
  total,
  tradeId,
  units,
  type Proof,
  type Prove,
  type Terms,
} from "../src/protocol";
import { prove as proveOffline } from "../src/server/prover";
import { operationOf } from "../src/server/relay";
import { balances, deposit, signWith } from "../src/vault/account";
import {
  acceptBid,
  askToLeave,
  bidToClose,
  bidToTakeOver,
} from "../src/vault/exits";
import { createLedger } from "../src/vault/ledger";
import { emptyVault, isOver, type Deal, type State } from "../src/vault/model";
import {
  gather,
  InsufficientFunds,
  withdraw,
  type Client,
  type Vault,
} from "../src/vault/notes";
import type { RelayCommand } from "../src/vault/relay-client";
import { syncVault } from "../src/vault/sync";
import {
  askToOpen,
  openPosition,
  prepareOpening,
  quoteOpening,
  settlePosition,
} from "../src/vault/trades";
import { livePrices } from "../src/volatility";
import {
  demoPath,
  isProduct,
  loadDemo,
  product,
  productNames,
  saveDemo,
  type Demo,
  type Name,
  type Product,
} from "./demo-state";
import { loadEnv, secretOf } from "./env";

// A whole trade between separate vaults with real USDC, and an attempt at each
// attack the contract must refuse. It runs the same steps as the browser. All
// the money is back in the traders' accounts at the end.
const PREMIUM = 20;
const CAP = 100;
const CLOSING_PRICE = 35;
const SALE_PRICE = 25;
const STAKES: Record<Name, number> = {
  buyer: PREMIUM,
  seller: CAP,
  newcomer: SALE_PRICE,
};
// Time to prove and confirm each step before expiry.
const TRADING_SECONDS = { default: 100, close: 180, sale: 180 };

// From contracts/src/error.rs.
const INVALID_PROOF = 2;
const TRADE_EXISTS = 4;
const TRADE_NOT_OPEN = 5;
const NOT_EXPIRED = 8;
const NOTE_SPENT = 10;
const WRONG_RECIPIENT = 15;

const prove: Prove = async (name, witness) => {
  const start = Date.now();
  const proof = await proveOffline(name, witness);
  console.log(`  Proved "${name}" in ${Date.now() - start} ms`);
  return proof;
};

// Everything the traders send goes through this account, as it would through a
// relay. It pays the fees and never holds their money.
function createSponsor(signer: Keypair, demo: () => Demo, save: () => void) {
  const address = signer.publicKey();
  let last: RelayCommand | undefined;
  async function relay(...command: RelayCommand) {
    const transaction = await prepare(address, operationOf(command));
    const envelope = transaction.toEnvelope();
    const cost =
      envelope.type === "envelopeTypeTx" &&
      envelope.v1.tx.ext.type === "sorobanData"
        ? envelope.v1.tx.ext.sorobanData.resources.instructions
        : 0;
    transaction.sign(signer);
    const hash = await submit(transaction);
    last = command;
    demo().hashes[command[0]] = hash;
    save();
    console.log(
      `  ${command[0]} · ${(cost / 1e6).toFixed(0)}M instructions · ${hash}`,
    );
    return hash;
  }
  return {
    relay,
    last: () => last,
    // Each attack must fail for its own reason, not because of a broken call.
    async refuses(what: string, code: number, operation: xdr.Operation) {
      const reason: unknown = await prepare(address, operation).then(
        () => "it was accepted",
        (error) => error,
      );
      if (!(reason instanceof ContractError) || reason.code !== code)
        throw Error(`Expected the contract to refuse ${what}`, {
          cause: reason,
        });
      console.log(`  Refused: ${what}`);
    },
  };
}

function createTrader(
  name: Name,
  signer: Keypair,
  client: Client,
  demo: Demo,
  save: () => void,
) {
  const address = signer.publicKey();
  const set = (state: State) => {
    demo.vaults[name] = state;
    save();
  };
  const vault: Vault = {
    state: () => demo.vaults[name],
    async addNotes(notes) {
      const state = demo.vaults[name];
      set({ ...state, notes: [...state.notes, ...notes] });
    },
  };
  return {
    name,
    address,
    client,
    vault,
    get state() {
      return demo.vaults[name];
    },
    set,
    deal: (): Deal | undefined => demo.vaults[name].deals[0],
    async sync() {
      const synced = await syncVault(demo.vaults[name], client.ledger);
      set(synced.state);
      return synced;
    },
    choose: (minimum: string) => gather(client, vault, BigInt(minimum)),
    async fund() {
      const { available } = await this.sync();
      const missing = BigInt(units(STAKES[name])) - total(available);
      if (missing <= 0n) return;
      const held = (await balances(address)).usdc ?? 0n;
      if (held < missing)
        throw Error(`${address} needs more USDC. Run npm run accounts.`);
      const note = newNote(String(missing));
      await vault.addNotes([note]);
      const hash = await deposit(address, note, signWith(signer));
      console.log(`  The ${name} deposits ${fmt(missing)} USDC · ${hash}`);
      await this.sync();
    },
  };
}
type Trader = ReturnType<typeof createTrader>;

async function strikeNear(kind: Product) {
  const { ticker, put } = product(kind);
  const price = (await livePrices())[ticker];
  if (!price) return kind === "refund" ? 1 : assert.fail("No live price");
  // A little in the money, so that the trade pays something.
  return Number((price * (put ? 1.001 : 0.999)).toPrecision(4));
}

async function draft(kind: Product): Promise<Terms> {
  const { market, put } = product(kind);
  const strike = await strikeNear(kind);
  const lead = kind === "close" || kind === "sale" ? kind : "default";
  const expiry = Math.ceil((now() + TRADING_SECONDS[lead]) / 300) * 300;
  return {
    t: [
      String(market),
      put ? "1" : "0",
      units(strike),
      // $10,000 of exposure.
      units((10_000 / strike).toFixed(6)),
      units(PREMIUM),
      units(CAP),
      "0",
      "0",
      random(),
    ],
    expiry,
    deadline: expiry - 10,
  };
}

type Sponsor = ReturnType<typeof createSponsor>;

async function open(
  kind: Product,
  buyer: Trader,
  seller: Trader,
  sponsor: Sponsor,
) {
  const saved = buyer.deal();
  if (saved && saved.status !== STATUS.unknown) return;
  if (saved && saved.until > now()) {
    console.log("Finishing the opening that was interrupted");
    buyer.set(await openPosition(buyer.client, buyer.state, saved, true));
  } else {
    // An offer nobody can accept any more never became a trade.
    for (const trader of [buyer, seller])
      trader.set({ ...trader.state, deals: [] });
    const terms = await draft(kind);
    console.log("The buyer asks, and the seller answers");
    const asked = await askToOpen(buyer.state, terms, 0);
    buyer.set(asked.state);
    const request = await unpack(seller.state, asked.code);
    assert("request" in request);
    const quoted = await quoteOpening(
      seller.client,
      seller.state,
      request.request,
      request.request.terms,
      seller.choose,
    );
    seller.set(quoted.state);
    const answer = await unpack(buyer.state, quoted.code);
    assert("reply" in answer && answer.reply.kind === "open");
    const deal = await prepareOpening(
      buyer.client,
      buyer.state,
      answer.reply,
      buyer.choose,
    );
    buyer.set({ ...buyer.state, deals: [deal, ...buyer.state.deals] });

    const [ours, theirs] = deal.opening!;
    const altered: Proof = { ...ours, s: [...ours.s] };
    altered.s[3] = "10";
    await sponsor.refuses(
      "an altered proof",
      INVALID_PROOF,
      calls.open(altered, theirs),
    );
    buyer.set(await openPosition(buyer.client, buyer.state, deal));
    await sponsor.refuses(
      "the same opening twice",
      TRADE_EXISTS,
      calls.open(ours, theirs),
    );
  }
  await Promise.all([buyer.sync(), seller.sync()]);
  assert.equal(buyer.deal()?.status, STATUS.open);
  assert.equal(seller.deal()?.status, STATUS.open);
}

async function closeEarly(buyer: Trader, seller: Trader, sponsor: Sponsor) {
  const deal = buyer.deal()!;
  if (isOver(deal)) return;
  console.log(`The buyer leaves early for $${CLOSING_PRICE}`);
  const asked = await askToLeave(buyer.state, deal);
  buyer.set(asked.state);
  const request = await unpack(seller.state, asked.code);
  assert("request" in request);
  const bid = await bidToClose(
    seller.client,
    seller.state,
    request.request,
    units(CLOSING_PRICE),
    now() + 120,
  );
  seller.set(bid.state);
  const answer = await unpack(buyer.state, bid.code);
  assert("reply" in answer && answer.reply.kind === "exit");
  const accepted = await acceptBid(
    buyer.client,
    buyer.state,
    answer.id,
    answer.reply,
  );
  buyer.set(accepted.state);
  await buyer.client.relay(...accepted.command);
  await sponsor.refuses(
    "the same closing twice",
    TRADE_NOT_OPEN,
    operationOf(accepted.command),
  );
}

async function sellPosition(buyer: Trader, newcomer: Trader, sponsor: Sponsor) {
  const deal = buyer.deal()!;
  if (isOver(deal)) return;
  console.log(`The buyer sells the position for $${SALE_PRICE}`);
  const asked = await askToLeave(buyer.state, deal);
  buyer.set(asked.state);
  const request = await unpack(newcomer.state, asked.code);
  assert("request" in request);
  const bid = await bidToTakeOver(
    newcomer.client,
    newcomer.state,
    request.request,
    units(SALE_PRICE),
    now() + 120,
    newcomer.choose,
  );
  newcomer.set(bid.state);
  const answer = await unpack(buyer.state, bid.code);
  assert("reply" in answer && answer.reply.kind === "exit");
  const accepted = await acceptBid(
    buyer.client,
    buyer.state,
    answer.id,
    answer.reply,
  );
  buyer.set(accepted.state);
  await buyer.client.relay(...accepted.command);
  await sponsor.refuses(
    "the same sale twice",
    TRADE_NOT_OPEN,
    operationOf(accepted.command),
  );
}

// Wait for expiry and settle at the oracle's price. Returns false when the
// refund has to wait for the price window to close.
async function settleAtExpiry(
  kind: Product,
  holder: Trader,
  seller: Trader,
  sponsor: Sponsor,
) {
  const { terms } = holder.deal()!;
  const { market, ticker } = product(kind);
  const { ledger } = holder.client;
  const unsettled = async () =>
    (await ledger.status(tradeId(terms))) === STATUS.open;
  const priced = async () => (await ledger.prices(terms.expiry))[market];
  const guess = Array<string>(MARKET_COUNT).fill("0");

  if ((await unsettled()) && now() < terms.expiry - 5)
    await sponsor.refuses(
      "a settlement before expiry",
      NOT_EXPIRED,
      calls.settle(await settle(prove, terms, guess)),
    );
  const refundAt = terms.expiry + PRICE_WINDOW_SECONDS + 10;
  const firstCheck = terms.expiry + 45;
  if (now() < firstCheck)
    console.log(
      "Waiting for the oracle until",
      new Date(firstCheck * 1000).toISOString(),
    );
  await sleep(Math.max(firstCheck - now(), 0) * 1000);

  // Anybody can settle. Let the seller do it for puts.
  const settler = kind === "put" ? seller : holder;
  for (let attempt = 0; await unsettled(); attempt++) {
    if ((await priced()) >= PRICE_LIMIT)
      await holder.client.relay("sample", terms.expiry);
    if ((await priced()) < PRICE_LIMIT) {
      await settlePosition(settler.client, { terms });
      const sent = sponsor.last();
      assert(sent?.[0] === "settle");
      await sponsor.refuses(
        "a second settlement",
        TRADE_NOT_OPEN,
        operationOf(sent),
      );
      break;
    }
    // A missing price can still arrive for two hours. Until then neither
    // trader can force a refund.
    if (kind === "refund" && now() < refundAt) {
      await sponsor.refuses(
        "a refund while a price can still arrive",
        INVALID_PROOF,
        calls.settle(await settle(prove, terms, guess)),
      );
      console.log(
        "No price is expected. Run npm run demo -- refund again after",
        new Date(refundAt * 1000).toISOString(),
      );
      return false;
    }
    if (attempt === 40) throw Error("No price yet. Rerun this demo to resume.");
    await sleep(12_000);
  }
  const price = String(await priced());
  console.log(
    price === "0"
      ? "  No price: both sides get their money back"
      : `  ${ticker} at expiry: $${fmt(price)}`,
  );
  if (kind === "refund")
    assert.equal(
      price,
      "0",
      "A price arrived, so this trade settled at it and was not refunded. Move its file out of build to try again.",
    );
  return true;
}

// Every trader takes the money out, to prove it is really theirs.
async function withdrawAll(trader: Trader, all: Trader[], sponsor: Sponsor) {
  const { available } = await trader.sync();
  const amount = total(available);
  const deal = trader.deal();
  if (deal)
    console.log(
      `The ${trader.name}'s position paid $${fmt(deal.received ?? "0")}`,
    );
  if (!amount) return;
  await withdraw(trader.client, trader.vault, amount, trader.address);
  const sent = sponsor.last();
  assert(sent?.[0] === "spend");
  const thief = all.find(({ address }) => address !== trader.address)!;
  await sponsor.refuses(
    "the withdrawal to somebody else",
    WRONG_RECIPIENT,
    calls.spend(thief.address, sent[2]),
  );
  await sponsor.refuses(
    "the withdrawal twice",
    NOTE_SPENT,
    calls.spend(trader.address, sent[2]),
  );
  console.log(`  The ${trader.name} has $${fmt(amount)} back in the account`);
}

async function run() {
  loadEnv();
  const kind = process.argv[2] || "call";
  if (!isProduct(kind))
    throw Error(`Run npm run demo -- ${productNames.join(", ")}.`);
  const signers = {
    buyer: secretOf("BUYER"),
    seller: secretOf("SELLER"),
    // Its vault is separate. Only the deposit comes from the same account.
    newcomer: secretOf("BUYER"),
  };
  const path = demoPath(kind);
  const saved = loadDemo(path);
  const demo: Demo = saved ?? {
    vaults: {
      buyer: emptyVault(signers.buyer.publicKey()),
      seller: emptyVault(signers.seller.publicKey()),
      newcomer: emptyVault(signers.newcomer.publicKey()),
    },
    hashes: {},
  };
  const save = () => saveDemo(path, demo);
  save();
  const { ticker } = product(kind);
  console.log(
    `${network.name} · ${contractId}\n${ticker} ${kind} ·`,
    saved ? "resuming the saved demo" : "new demo",
  );
  const sponsor = createSponsor(secretOf("DEMO_SPONSOR"), () => demo, save);
  const client = { prove, relay: sponsor.relay, ledger: createLedger() };
  const [buyer, seller, newcomer] = (
    ["buyer", "seller", "newcomer"] as const
  ).map((name) => createTrader(name, signers[name], client, demo, save));
  const traders = kind === "sale" ? [buyer, newcomer, seller] : [buyer, seller];

  if (!buyer.deal() || buyer.deal()?.status === STATUS.unknown) {
    // One account can only send one transaction at a time.
    await Promise.all([
      (async () => {
        await buyer.fund();
        if (kind === "sale") await newcomer.fund();
      })(),
      seller.fund(),
    ]);
    await open(kind, buyer, seller, sponsor);
  } else for (const trader of traders) await trader.sync();

  const { terms } = buyer.deal()!;
  if (kind === "close") await closeEarly(buyer, seller, sponsor);
  else {
    if (kind === "sale") {
      await sellPosition(buyer, newcomer, sponsor);
      await Promise.all([newcomer.sync(), seller.sync()]);
      assert.equal(
        tradeId(newcomer.deal()!.terms),
        tradeId(seller.deal()!.terms),
        "Both holders must follow the trade to its new ID.",
      );
    }
    const holder = kind === "sale" ? newcomer : buyer;
    if (!isOver(holder.deal()!))
      if (!(await settleAtExpiry(kind, holder, seller, sponsor))) return;
  }

  for (const trader of traders) await trader.sync();
  const paid = [kind === "sale" ? newcomer : buyer, seller].map((trader) =>
    BigInt(trader.deal()!.received!),
  );
  assert.equal(paid[0] + paid[1], pot(terms));
  assert(paid[0] <= BigInt(parseTrade(terms).cap));
  for (const trader of traders) await withdrawAll(trader, traders, sponsor);

  console.log(`PASS · ${kind} · $${fmt(pot(terms))} distributed`);
  const { open: opened, settle: settled, close, transfer } = demo.hashes;
  const hashes = [opened, transfer, settled ?? close].filter(Boolean);
  if (hashes.length) console.log("npm run inspect --", hashes.join(" "));
}

run().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message, error.cause ?? "");
    if (!(error instanceof InsufficientFunds))
      console.error("Rerun the same command in this folder to resume.");
    process.exit(1);
  },
);
