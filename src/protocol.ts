import { isRecord } from "./validation";
import type { CircuitSignals, Groth16Proof, PublicSignals } from "snarkjs";
import { poseidon1, poseidon2, poseidon3, poseidon6 } from "poseidon-lite";
import { LEVELS, type NoteTree } from "./tree";

// Order is part of the deployed ABI. Keep in sync with contracts/src/oracle.rs.
export const tickers =
  "BTC ETH XLM SOL XRP ADA AVAX DOT LINK ATOM UNI DAI USDC USDT EURC MATIC EUR GBP CHF CAD MXN ARS BRL THB XAU".split(
    " ",
  );
export const MARKET_COUNT = tickers.length;
export const FIAT_MARKET_START = 16;
export const EXPIRY_INTERVAL_SECONDS = 300;
export const PRICE_WINDOW_SECONDS = 7200;
export const PRICE_LIMIT = 1n << 60n;
export const SIGNAL_COUNTS = {
  fund: 8,
  spend: 8,
  settle: 4,
  close: 5,
  transfer: 5,
} as const;
// What the contract stores for a trade. See contracts/src/lib.rs.
export const STATUS = {
  unknown: 0,
  open: 1,
  settled: 2,
  closed: 3,
  transferred: 4,
} as const;
export type TradeStatus = (typeof STATUS)[keyof typeof STATUS];
export const isTradeStatus = (value: unknown): value is TradeStatus =>
  Object.values(STATUS).some((status) => status === value);
export type Side = 0 | 1;
export const isSide = (value: unknown): value is Side =>
  value === 0 || value === 1;
export const other = (side: Side): Side => (side === 0 ? 1 : 0);
const SALT_BITS = 128;
const DECIMALS = 6;
export const scale = 10n ** BigInt(DECIMALS);
export const now = () => Math.floor(Date.now() / 1000);

// Amounts are decimal strings of integer micro-units on the wire. Only convert
// to a floating point number at the display boundary.
export const fmt = (value: string | bigint) => Number(value) / Number(scale);

// Round the decimal representation once. Multiplying a binary float by 1e6
// first can move an exact half-unit below the rounding threshold.
export function units(value: string | number): string {
  const text = String(value);
  const match = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!match || (!match[1] && !match[2]) || !Number.isFinite(Number(text)))
    throw Error("Expected a nonnegative decimal amount");

  if (Number(text) === 0) return "0";
  const [, whole, fraction = "", exponent = "0"] = match;
  const digits = whole + fraction;
  const end = whole.length + DECIMALS + Number(exponent);
  if (end < 0) return "0";
  if (end >= digits.length) return BigInt(digits.padEnd(end, "0")).toString();
  const truncated = BigInt(digits.slice(0, end) || "0");
  return String(truncated + (digits[end] >= "5" ? 1n : 0n));
}

export type Terms = { t: string[]; expiry: number; deadline: number };
export type Note = { secret: string; salt: string; value: string };
// A note for somebody else. Only its owner knows the secret behind the key.
export type Output = { owner: string; salt: string; value: string };
export type Proof = { p: string; s: string[] };
export type Prove = (
  name: keyof typeof SIGNAL_COUNTS,
  witness: CircuitSignals,
) => Promise<Proof>;

export function isScalar(value: unknown): value is string {
  return typeof value === "string" && /^(0|[1-9]\d{0,76})$/.test(value);
}

export function isNote(value: unknown): value is Note {
  return (
    isRecord(value) &&
    isScalar(value.secret) &&
    isScalar(value.salt) &&
    isScalar(value.value)
  );
}

export function isProof(
  value: unknown,
  circuit: keyof typeof SIGNAL_COUNTS,
): value is Proof {
  return (
    isRecord(value) &&
    typeof value.p === "string" &&
    /^[a-f0-9]{512}$/i.test(value.p) &&
    Array.isArray(value.s) &&
    value.s.length === SIGNAL_COUNTS[circuit] &&
    value.s.every(isScalar)
  );
}

// Validate the persisted wire format without using the current time. Expired
// terms are still needed for recovering a position or settling after expiry.
export function isTerms(value: unknown): value is Terms {
  if (!isRecord(value)) return false;
  const { t, expiry, deadline } = value;
  return (
    Array.isArray(t) &&
    t.length === 9 &&
    t.every(isScalar) &&
    Number(t[0]) < MARKET_COUNT &&
    (t[1] === "0" || t[1] === "1") &&
    t
      .slice(2, 6)
      .every((amount) => Number.isSafeInteger(+amount) && +amount > 0) &&
    +t[4] < +t[5] &&
    typeof expiry === "number" &&
    Number.isSafeInteger(expiry) &&
    typeof deadline === "number" &&
    Number.isSafeInteger(deadline) &&
    deadline > 0 &&
    deadline < expiry &&
    expiry % EXPIRY_INTERVAL_SECONDS === 0
  );
}

// Keep the witness array in Circom order. Use named fields for business logic.
export function parseTrade({ t, expiry, deadline }: Terms) {
  const [
    market,
    put,
    strike,
    quantity,
    premium,
    cap,
    buyerKey,
    sellerKey,
    salt,
  ] = t;
  return {
    market: Number(market),
    put: put === "1",
    strike,
    quantity,
    premium,
    cap,
    buyerKey,
    sellerKey,
    salt,
    expiry,
    deadline,
  };
}

// What each trader pays in, and what the two of them share at the end.
export const stake = (terms: Terms, side: Side) => terms.t[side === 0 ? 4 : 5];
export const pot = (terms: Terms) =>
  BigInt(stake(terms, 0)) + BigInt(stake(terms, 1));

export const hex = (data: Uint8Array) =>
  Array.from(data, (x) => x.toString(16).padStart(2, "0")).join("");
export const bytes = (text: string) =>
  Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
export const random = () =>
  BigInt("0x" + hex(crypto.getRandomValues(new Uint8Array(31)))).toString();
export const key = (secret: string) => poseidon1([secret]).toString();
export const newSalt = () =>
  BigInt.asUintN(SALT_BITS, BigInt(random())).toString();
export const newNote = (value: string): Note => ({
  secret: random(),
  salt: newSalt(),
  value,
});
export const output = ({ secret, salt, value }: Note): Output => ({
  owner: key(secret),
  salt,
  value,
});
export const outputCommitment = ({ owner, salt, value }: Output) =>
  poseidon3([owner, salt, value]).toString();
export const commitment = (note: Note) => outputCommitment(output(note));
export const nf = (note: Note) =>
  poseidon2([note.secret, commitment(note)]).toString();
export const tradeId = ({ t, expiry, deadline }: Terms) =>
  poseidon6([
    poseidon6(t.slice(0, 6)),
    ...t.slice(6),
    expiry,
    deadline,
  ]).toString();
// Check the public fields against the saved trade before reusing a proof.
// Soroban still verifies the proof itself when opening the trade.
export function matchesFunding(proof: Proof, terms: Terms, side: number) {
  const [id, , , , expiry, deadline, role] = proof.s;
  return (
    id === tradeId(terms) &&
    expiry === String(terms.expiry) &&
    deadline === String(terms.deadline) &&
    role === String(side)
  );
}

// Only the traders know the terms' salt, so nobody else can test guesses of a
// payout against the public note.
export const payoutSalt = (terms: Terms) =>
  poseidon2([terms.t[8], tradeId(terms)]).toString();

export function pack({
  proof,
  publicSignals,
}: {
  proof: Groth16Proof;
  publicSignals: PublicSignals;
}): Proof {
  // Soroban expects each Fp2 pair in the opposite order from snarkjs.
  const words = [
    ...proof.pi_a.slice(0, 2),
    ...proof.pi_b.slice(0, 2).flatMap(([a, b]) => [b, a]),
    ...proof.pi_c.slice(0, 2),
  ];
  return {
    p: words.map((n) => BigInt(n).toString(16).padStart(64, "0")).join(""),
    s: publicSignals.map(String),
  };
}

// The circuits spend two notes at a time. An empty note fills the second place
// and needs no position in the tree.
function spending(notes: Note[], tree: NoteTree) {
  if (notes.length < 1 || notes.length > 2)
    throw Error("Spend one or two notes at a time");
  const [first, second] = notes.map((note) => tree.locate(commitment(note)));
  if (second && second.root !== first.root)
    throw Error("These notes are too far apart. Spend them separately.");
  const nowhere = { index: 0, siblings: Array<string>(LEVELS).fill("0") };
  const both = [notes[0], notes[1] ?? newNote("0")];
  const places = [first, second ?? nowhere];
  return {
    root: first.root,
    secret: both.map((note) => note.secret),
    value: both.map((note) => note.value),
    salt: both.map((note) => note.salt),
    index: places.map((place) => place.index),
    siblings: places.map((place) => place.siblings),
    nullifiers: both.map(nf),
  };
}

export const total = (notes: { value: string }[]) =>
  notes.reduce((sum, note) => sum + BigInt(note.value), 0n);

function assertSide(side: number): asserts side is Side {
  if (!isSide(side)) throw Error("Expected buyer (0) or seller (1)");
}

export async function fund(
  prove: Prove,
  terms: Terms,
  side: number,
  notes: Note[],
  tree: NoteTree,
) {
  assertSide(side);
  const value = total(notes) - BigInt(stake(terms, side));
  if (value < 0n) throw Error("These notes do not cover the trade");
  const change = newNote(String(value));
  const { nullifiers, ...inputs } = spending(notes, tree);
  const proof = await prove("fund", {
    ...terms,
    side,
    ...inputs,
    changeKey: key(change.secret),
    changeSalt: change.salt,
  });
  if (
    !matchesFunding(proof, terms, side) ||
    proof.s[1] !== nullifiers[0] ||
    proof.s[2] !== nullifiers[1] ||
    proof.s[3] !== commitment(change)
  )
    throw Error("Funding proof mismatch");
  return { proof, change };
}

// Match contracts/src/vault.rs: the purpose, then what the proof is for.
export const PURPOSE = { withdrawal: 0, purchase: 1 } as const;
export async function context(purpose: number, subject: Uint8Array) {
  const data = new Uint8Array([purpose, ...subject]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [digest.slice(0, 16), digest.slice(16)].map((half) =>
    BigInt("0x" + hex(half)).toString(),
  );
}

// What a payment for a position is bound to: the trade it becomes and how long
// the offer stands.
export function saleContext(next: string, until: number) {
  const text =
    BigInt(next).toString(16).padStart(64, "0") +
    until.toString(16).padStart(16, "0");
  return context(PURPOSE.purchase, bytes(text));
}

// Turn notes into a public amount and two new notes that hold the rest.
export async function spend(
  prove: Prove,
  notes: Note[],
  tree: NoteTree,
  amount: bigint,
  boundTo: string[],
  outputs: [Output, Output],
) {
  if (total(notes) !== amount + total(outputs))
    throw Error("The new notes do not match the money spent");
  const { nullifiers, ...inputs } = spending(notes, tree);
  const proof = await prove("spend", {
    ...inputs,
    amount: String(amount),
    context: boundTo,
    outKey: outputs.map((note) => note.owner),
    outSalt: outputs.map((note) => note.salt),
    outValue: outputs.map((note) => note.value),
  });
  const expected = [
    ...nullifiers,
    ...outputs.map(outputCommitment),
    inputs.root,
    String(amount),
    ...boundTo,
  ];
  if (proof.s.join() !== expected.join()) throw Error("Payment proof mismatch");
  return proof;
}

// A zero observation means a confirmed refund. An unsealed oracle entry
// (u64::MAX) must never be interpreted as a price or a refund.
function confirmedPrice(price: string) {
  const value = BigInt(price);
  if (value >= PRICE_LIMIT)
    throw Error("Oracle observation pending. Retry after the next ledger.");
  if (value < 0n) throw Error("Invalid oracle price");
  return value;
}

export function outcome(terms: Terms, price: string, side: number) {
  assertSide(side);
  const { put, strike, quantity, cap } = parseTrade(terms);
  const observed = confirmedPrice(price);
  if (observed === 0n) return stake(terms, side);

  // Match settle.circom: clamp the intrinsic value, floor once to micro-USD,
  // then cap the buyer's payout. The seller receives the entire remainder.
  const difference = put
    ? BigInt(strike) - observed
    : observed - BigInt(strike);
  const gross = difference > 0n ? (difference * BigInt(quantity)) / scale : 0n;
  const payout = gross > BigInt(cap) ? BigInt(cap) : gross;
  return String(side === 0 ? payout : pot(terms) - payout);
}

export async function settle(prove: Prove, terms: Terms, prices: string[]) {
  const { market } = parseTrade(terms);
  if (prices.length !== MARKET_COUNT || prices[market] === undefined)
    throw Error("Incomplete oracle batch");
  confirmedPrice(prices[market]);
  const proof = await prove("settle", { ...terms, prices });
  // The contract appends all oracle prices itself.
  return { p: proof.p, s: proof.s.slice(0, SIGNAL_COUNTS.settle) };
}

// Both traders' notes when the buyer receives `payout` and the seller the rest.
export function payoutNotes(terms: Terms, payout: string): [string, string] {
  const { buyerKey, sellerKey } = parseTrade(terms);
  const rest = pot(terms) - BigInt(payout);
  if (BigInt(payout) < 0n || rest < 0n) throw Error("Invalid payout");
  const salt = payoutSalt(terms);
  return [
    outputCommitment({ owner: buyerKey, salt, value: payout }),
    outputCommitment({ owner: sellerKey, salt, value: String(rest) }),
  ];
}

export function matchesClosing(
  proof: Proof,
  terms: Terms,
  side: number,
  payout: string,
  until: number,
) {
  const expected = [
    tradeId(terms),
    ...payoutNotes(terms, payout),
    String(side),
    String(until),
  ];
  return proof.s.join() === expected.join();
}

// One trader's consent to end the trade now at an agreed payout.
export async function agreeToClose(
  prove: Prove,
  terms: Terms,
  side: number,
  secret: string,
  payout: string,
  until: number,
) {
  assertSide(side);
  const proof = await prove("close", { ...terms, side, secret, payout, until });
  if (!matchesClosing(proof, terms, side, payout, until))
    throw Error("Closing proof mismatch");
  return proof;
}

// The same trade with a new holder on one side.
export function withHolder(terms: Terms, side: number, holder: string): Terms {
  assertSide(side);
  const t = [...terms.t];
  t[6 + side] = holder;
  return { ...terms, t };
}

export async function handOver(
  prove: Prove,
  terms: Terms,
  side: number,
  secret: string,
  holder: string,
  payment: string,
  until: number,
) {
  const proof = await prove("transfer", {
    ...terms,
    side,
    secret,
    newKey: holder,
    payment,
    until,
  });
  const expected = [
    tradeId(terms),
    tradeId(withHolder(terms, side, holder)),
    holder,
    payment,
    String(until),
  ];
  if (proof.s.join() !== expected.join())
    throw Error("Transfer proof mismatch");
  return proof;
}
