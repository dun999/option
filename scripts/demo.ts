import {
  type Trade,
  type Product,
  type Pair,
  type Wallets,
  demoPath,
  loadDemo,
  saveDemo,
  newWallets,
  isProduct,
  product,
} from "./demo-state";
import { Keypair } from "@stellar/stellar-sdk";
import { prove as proveOffline } from "../src/server/prover";
import { read, calls as c, send, prepare } from "../src/chain";
import {
  payoutSalt,
  type Terms,
  type Note,
  PRICE_LIMIT,
  MARKET_COUNT,
  EXPIRY_INTERVAL_SECONDS,
  PRICE_WINDOW_SECONDS,
  parseTrade,
  commitment,
  nf,
  exit,
  settle,
  tradeId,
  outcome,
  fund,
  random,
  key,
  now,
  units,
  fmt,
  type Prove,
} from "../src/protocol";
import { ContractError } from "../src/contract-errors";
import fs from "node:fs";
import assert from "node:assert/strict";
if (!fs.existsSync(".env.local")) {
  console.error(
    "Run npm run accounts first to create disposable Testnet keys.",
  );
  process.exit(1);
}
process.loadEnvFile(".env.local");
const [buyer, seller, sponsor] = ["BUYER", "SELLER", "SPONSOR"].map((x) =>
  Keypair.fromSecret(process.env[x + "_SECRET"]!),
);
const prove: Prove = async (name, witness) => {
  const start = Date.now();
  const proof = await proveOffline(name, witness);
  console.log(name, Date.now() - start, "ms");
  return proof;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The SDK also reports a failed account lookup as "Account not found".
const networkFailure =
  /fetch failed|ECONNRESET|ETIMEDOUT|timeout|not responding|^Account not found:/i;
// Retry only read-only RPC requests. A failed send needs an on-chain status check.
async function retryRead<T>(rpc: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpc();
    } catch (error) {
      if (
        attempt >= 2 ||
        !(error instanceof Error) ||
        !networkFailure.test(error.message)
      )
        throw error;
      console.warn(
        "Testnet RPC read interrupted. Retrying",
        attempt + 1,
        "of 2.",
      );
      await wait(500 * 2 ** attempt);
    }
  }
}
const simulate = (op: Parameters<typeof prepare>[1]) =>
  retryRead(() => prepare(sponsor.publicKey(), op));
// Each attack must fail for its own reason, not because of a malformed call.
async function refused(op: Parameters<typeof prepare>[1], code: number) {
  await assert.rejects(
    simulate(op),
    (error) => error instanceof ContractError && error.code === code,
  );
}
const exec = async (
  label: string,
  k: Keypair,
  op: Parameters<typeof send>[1],
) => {
  const hash = await send(k, op, true);
  console.log(label, hash);
  return hash;
};
const accounts = [buyer, seller];
// From contracts/src/error.rs.
const INVALID_PROOF = 2;
const TRADE_EXISTS = 4;
const TRADE_NOT_OPEN = 5;
const NOT_EXPIRED = 8;
const NOTE_SPENT = 10;
const WRONG_RECIPIENT = 15;
async function run() {
  const kind = process.argv[2] || "call";
  assert(isProduct(kind), "Run npm run demo -- call, put or refund");
  fs.mkdirSync("build", { recursive: true });
  const path = demoPath(kind);
  console.log(
    "Stellar Testnet ·",
    product(kind).ticker,
    kind,
    fs.existsSync(path) ? "· resuming saved demo" : "· new demo",
  );
  const checkpoint = fs.existsSync(path) ? loadDemo(path, kind) : newWallets();
  if (!fs.existsSync(path)) saveDemo(path, checkpoint);
  const trade = await openTrade(kind, path, checkpoint);
  await verifyOpening(kind, trade);
  if (kind === "refund" && (await awaitingRefund(trade))) return;
  const outputs = await settleTrade(kind, path, trade);
  await withdrawPayouts(kind, trade, outputs);
}

async function openTrade(
  kind: Product,
  path: string,
  wallets: Wallets | Trade,
): Promise<Trade> {
  if ("terms" in wallets) {
    const status = await read(c.status(tradeId(wallets.terms)));
    if (status !== 0) {
      wallets.open ??= "confirmed";
      saveDemo(path, wallets);
      return wallets;
    }
    // Never replace the recovery record for an operation which could be in flight.
    if (wallets.open || now() < wallets.terms.deadline)
      throw Error(
        "Confirmation pending. Check the opening before retrying after its deadline.",
      );
  }
  for (const [i, k] of accounts.entries()) {
    const addr = k.publicKey(),
      n = wallets.notes[i];
    if ((await read(c.balance(addr))) < BigInt(n.value))
      await exec("Faucet", k, c.faucet(addr));
    if (!(await read(c.note(commitment(n), nf(n)))))
      await exec("Deposit", k, c.deposit(addr, n));
    assert(await read(c.note(commitment(n), nf(n))));
  }
  const recent = (await read(c.recent())).map(String);
  const expiry =
    Math.ceil((now() + 80) / EXPIRY_INTERVAL_SECONDS) * EXPIRY_INTERVAL_SECONDS;
  const { market, put, strike, quantity } = product(kind);
  const terms: Terms = {
    expiry,
    deadline: expiry - 5,
    t: [
      String(market),
      put ? "1" : "0",
      units(strike),
      units(quantity),
      units(100),
      units(500),
      ...wallets.keys.map(key),
      random(),
    ],
  };
  console.log("Expiry", new Date(expiry * 1000));
  const [b, s] = await Promise.all(
    wallets.notes.map((n, i) => fund(prove, terms, i, n, recent)),
  );

  const trade: Trade = {
    notes: wallets.notes,
    keys: wallets.keys,
    terms,
    change: [b.change, s.change],
    openArgs: [b.proof, s.proof],
  };
  saveDemo(path, trade);
  const bad = structuredClone(b.proof);
  bad.s[2] = "10";
  await refused(c.open(bad, s.proof), INVALID_PROOF);
  console.log("Altered proof rejected");
  trade.open = await exec("Open", sponsor, c.open(b.proof, s.proof));
  saveDemo(path, trade);
  return trade;
}

async function verifyOpening(kind: Product, trade: Trade) {
  const { terms } = trade,
    id = tradeId(terms);
  // After the deadline the contract refuses every opening as an expired quote.
  if (now() < terms.deadline) {
    await refused(c.open(...trade.openArgs), TRADE_EXISTS);
    console.log("Replay rejected");
  }
  if (now() < terms.expiry) {
    const bad = {
      p: "0".repeat(512),
      s: [id, "1", "2", String(terms.expiry), String(terms.deadline)],
    };
    await refused(c.settle(bad), NOT_EXPIRED);
    console.log("Early settlement rejected");
    if (kind === "refund") return;
    const checkAt = terms.expiry + (kind === "put" ? 105 : 45);
    console.log(
      "Waiting for Reflector. First check at",
      new Date(checkAt * 1000).toISOString(),
    );
    await wait(1000 * (checkAt - now()));
  }
}

// A missing price can still arrive for two hours. Until then neither trader can
// force a refund, so stop here and let the same command resume the trade.
async function awaitingRefund({ terms }: Trade) {
  const refundAt = terms.expiry + PRICE_WINDOW_SECONDS + 10;
  if (now() >= refundAt) return false;
  if (now() >= terms.expiry) {
    const prices = Array<string>(MARKET_COUNT).fill("0");
    await refused(c.settle(await settle(prove, terms, prices)), INVALID_PROOF);
    console.log("Refund before the window closes rejected");
  }
  console.log(
    "No price expected. Run npm run demo -- refund again after",
    new Date(refundAt * 1000).toISOString(),
  );
  return true;
}

function payouts({ keys, terms }: Trade, price: string): Pair<Note> {
  const salt = payoutSalt(terms);
  const payout = (side: 0 | 1) => ({
    secret: keys[side],
    value: outcome(terms, price, side),
    salt,
  });
  return [payout(0), payout(1)];
}

async function settleTrade(
  kind: Product,
  path: string,
  trade: Trade,
): Promise<Pair<Note>> {
  const { terms } = trade;
  const { market, ticker } = product(kind);
  const id = tradeId(terms);
  const pricesAtExpiry = async () =>
    (await read(c.batch(terms.expiry))).map(String);
  if ((await read(c.status(id))) === 2) {
    trade.settled ??= "confirmed";
    trade.outputs = payouts(trade, (await pricesAtExpiry())[market]);
  } else if (!trade.settled) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const prices = await pricesAtExpiry();
      const price = prices[market];
      if (BigInt(price) < PRICE_LIMIT) {
        console.log(
          price === "0"
            ? "Missing price, refunding"
            : ticker + " at expiry · $" + fmt(price),
        );
        const proof = await settle(prove, terms, prices);
        trade.outputs = payouts(trade, price);
        assert.deepEqual(proof.s.slice(1, 3), trade.outputs.map(commitment));
        trade.settled = await exec(
          kind === "put" ? "Settle (seller)" : "Settle (buyer)",
          kind === "put" ? seller : buyer,
          c.settle(proof),
        );
        saveDemo(path, trade);
        await refused(c.settle(proof), TRADE_NOT_OPEN);
        console.log("Second settlement rejected");
        break;
      }
      if (attempt % 6 === 0)
        await exec(
          "Oracle snapshot",
          sponsor,
          c.sample(terms.expiry, 0, MARKET_COUNT),
        );
      await wait(12000);
    }
  }
  assert(
    trade.outputs && (await read(c.status(id))) === 2,
    "Settlement pending. Rerun the same demo to resume.",
  );
  saveDemo(path, trade);
  return trade.outputs;
}

async function withdrawPayouts(
  kind: Product,
  trade: Trade,
  outputs: Pair<Note>,
) {
  const { premium, cap } = parseTrade(trade.terms);
  const total = BigInt(outputs[0].value) + BigInt(outputs[1].value);
  assert.equal(total, BigInt(premium) + BigInt(cap));
  assert(BigInt(outputs[0].value) <= BigInt(cap));
  const recent = (await read(c.recent())).map(String);
  for (const i of [0, 1]) {
    const n = outputs[i],
      k = accounts[i];
    console.log(
      i === 0 ? "Buyer payout" : "Seller payout",
      fmt(n.value),
      "test USD",
    );
    if (n.value !== "0" && (await read(c.note(commitment(n), nf(n))))) {
      const proof = await exit(prove, n, recent, k.rawPublicKey());
      const other = accounts[1 - i].publicKey();
      await refused(c.withdraw(other, proof), WRONG_RECIPIENT);
      console.log("Redirected withdrawal rejected");
      await exec("Withdraw", sponsor, c.withdraw(k.publicKey(), proof));
      assert.equal(await read(c.note(commitment(n), nf(n))), false);
      await refused(c.withdraw(k.publicKey(), proof), NOTE_SPENT);
      console.log("Second withdrawal rejected");
    }
  }
  console.log("PASS ·", kind, "settled ·", fmt(total), "test USD distributed");
  if (
    trade.open &&
    trade.settled &&
    [trade.open, trade.settled].every((hash) => /^[0-9a-f]{64}$/.test(hash))
  )
    console.log("npm run inspect --", trade.open, trade.settled);
}
run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e.message);
    if (
      networkFailure.test(e.message) ||
      /confirmation pending/i.test(e.message)
    )
      console.error(
        "Check Testnet connectivity and funding with npm run accounts, then rerun this command in the same folder to resume.",
      );
    process.exit(1);
  });
