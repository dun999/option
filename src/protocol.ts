import { isRecord } from "./validation";
import type { CircuitSignals, Groth16Proof, PublicSignals } from "snarkjs";
import { poseidon1, poseidon2, poseidon3, poseidon6 } from "poseidon-lite";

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
export const SIGNAL_COUNTS = { fund: 10, exit: 8, settle: 5 } as const;
const RING_SIZE = 4;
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

export function isFundingProof(value: unknown): value is Proof {
  return (
    isRecord(value) &&
    typeof value.p === "string" &&
    /^[a-f0-9]{512}$/i.test(value.p) &&
    Array.isArray(value.s) &&
    value.s.length === SIGNAL_COUNTS.fund &&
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

export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
export const random = () =>
  BigInt("0x" + hex(crypto.getRandomValues(new Uint8Array(31)))).toString();
export const key = (secret: string) => poseidon1([secret]).toString();
export const newNote = (value: string): Note => ({
  secret: random(),
  salt: BigInt.asUintN(SALT_BITS, BigInt(random())).toString(),
  value,
});
export const commitment = (note: Note) =>
  poseidon3([key(note.secret), note.salt, note.value]).toString();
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
  const [id, , , expiry, deadline, role] = proof.s;
  return (
    id === tradeId(terms) &&
    expiry === String(terms.expiry) &&
    deadline === String(terms.deadline) &&
    role === String(side)
  );
}

export const payoutSalt = (terms: Terms) =>
  (BigInt(tradeId(terms)) + (1n << BigInt(SALT_BITS))).toString();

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

const randomIndex = (length: number) =>
  crypto.getRandomValues(new Uint32Array(1))[0] % length;

function spend(note: Note, recent: string[]) {
  const id = commitment(note);
  const others = Array.from(new Set(recent.filter((n) => n !== id)));
  const candidates = [id];
  while (candidates.length < RING_SIZE && others.length)
    candidates.push(...others.splice(randomIndex(others.length), 1));
  // A young vault can have too few notes. Repeat any candidate at random,
  // because always repeating the real one would point it out.
  const ring = [...candidates];
  while (ring.length < RING_SIZE)
    ring.push(candidates[randomIndex(candidates.length)]);
  for (let i = ring.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [ring[i], ring[j]] = [ring[j], ring[i]];
  }
  return { ...note, ring };
}

function assertSide(side: number): asserts side is 0 | 1 {
  if (side !== 0 && side !== 1) throw Error("Expected buyer (0) or seller (1)");
}

export async function fund(
  prove: Prove,
  terms: Terms,
  side: number,
  note: Note,
  recent: string[],
) {
  assertSide(side);
  const { premium, cap } = parseTrade(terms);
  const value = BigInt(note.value) - BigInt(side === 0 ? premium : cap);
  if (value < 0n) throw Error("Choose a larger shielded note");
  const change = newNote(String(value));
  const proof = await prove("fund", {
    ...terms,
    side,
    ...spend(note, recent),
    changeKey: key(change.secret),
    changeSalt: change.salt,
  });
  if (
    !matchesFunding(proof, terms, side) ||
    proof.s[1] !== nf(note) ||
    proof.s[2] !== commitment(change)
  )
    throw Error("Funding proof mismatch");
  return { proof, change };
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
  const { put, strike, quantity, premium, cap } = parseTrade(terms);
  const observed = confirmedPrice(price);
  if (observed === 0n) return side === 0 ? premium : cap;

  // Match settle.circom: clamp the intrinsic value, floor once to micro-USD,
  // then cap the buyer's payout. The seller receives the entire remainder.
  const difference = put
    ? BigInt(strike) - observed
    : observed - BigInt(strike);
  const gross = difference > 0n ? (difference * BigInt(quantity)) / scale : 0n;
  const payout = gross > BigInt(cap) ? BigInt(cap) : gross;
  return String(side === 0 ? payout : BigInt(cap) + BigInt(premium) - payout);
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

export async function exit(
  prove: Prove,
  note: Note,
  recent: string[],
  publicKey: Uint8Array,
) {
  if (publicKey.length !== 32)
    throw Error("Expected a 32-byte Stellar public key");
  const recipient = [publicKey.slice(0, 16), publicKey.slice(16)].map((half) =>
    BigInt("0x" + hex(half)).toString(),
  );
  return prove("exit", { ...spend(note, recent), recipient });
}
