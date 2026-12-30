import { isRecord } from "../src/validation";
import { readFileSync } from "node:fs";
import deployment from "../src/deployment.json";
import { writePrivateJson } from "../src/server/private-file";
import {
  isFundingProof,
  isNote,
  isScalar,
  isTerms,
  key,
  newNote,
  parseTrade,
  random,
  matchesFunding,
  tickers,
  commitment,
  nf,
  units,
  type Note,
  type Proof,
  type Terms,
} from "../src/protocol";

// Reflector has no DAI price on Testnet, so the refund trade meets a real
// outage: no price arrives and both traders get their money back.
const products = {
  call: { market: "BTC", put: false, strike: 40_000, quantity: 0.025 },
  put: { market: "BTC", put: true, strike: 52_000, quantity: 0.025 },
  refund: { market: "DAI", put: false, strike: 1, quantity: 1000 },
};
export type Product = keyof typeof products;
export const isProduct = (value: string): value is Product =>
  Object.hasOwn(products, value);
export function product(kind: Product) {
  const { market, ...rest } = products[kind];
  return { ...rest, ticker: market, market: tickers.indexOf(market) };
}
export type Pair<T> = [buyer: T, seller: T];
export type Wallets = { notes: Pair<Note>; keys: Pair<string> };

// The CLI persists this shape before sending the opening transaction. A lost
// response can then be reconciled by trade ID without losing either secret.
export type Trade = Wallets & {
  terms: Terms;
  change: Pair<Note>;
  openArgs: Pair<Proof>;
  open?: string;
  settled?: string;
  outputs?: Pair<Note>;
};

// A saved demo belongs to one deployment and cannot resume on another.
export const demoPath = (kind: Product) =>
  `build/demo-${kind}-${deployment.id}.json`;

export function newWallets(): Wallets {
  return {
    notes: [newNote(units(2000)), newNote(units(2000))],
    keys: [random(), random()],
  };
}

function pair<T>(
  value: unknown,
  check: (item: unknown) => item is T,
): value is Pair<T> {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    check(value[0]) &&
    check(value[1])
  );
}

function confirmed(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value === "confirmed" || /^[a-f0-9]{64}$/i.test(value))
  );
}

function validState(value: unknown, kind: Product): value is Wallets | Trade {
  if (
    !isRecord(value) ||
    !pair(value.notes, isNote) ||
    !pair(value.keys, isScalar)
  )
    return false;
  if (!("terms" in value))
    return !("openArgs" in value || "open" in value || "settled" in value);
  const { terms, change, openArgs, open, settled, outputs } = value;
  if (
    !isTerms(terms) ||
    !pair(change, isNote) ||
    !pair(openArgs, isFundingProof)
  )
    return false;
  const trade = parseTrade(terms);
  const expected = product(kind);
  const notes = value.notes;
  return (
    trade.market === expected.market &&
    trade.put === expected.put &&
    trade.buyerKey === key(value.keys[0]) &&
    trade.sellerKey === key(value.keys[1]) &&
    openArgs.every(
      (proof, side) =>
        matchesFunding(proof, terms, side) &&
        proof.s[1] === nf(notes[side]) &&
        proof.s[2] === commitment(change[side]),
    ) &&
    (open === undefined || confirmed(open)) &&
    (settled === undefined || (confirmed(open) && confirmed(settled))) &&
    (outputs === undefined || pair(outputs, isNote))
  );
}

export function loadDemo(path: string, kind: Product): Wallets | Trade {
  const raw = readFileSync(path, "utf8");
  try {
    const state: unknown = JSON.parse(raw);
    if (validState(state, kind)) return state;
  } catch {
    // Do not include any of the file's private data in diagnostics.
  }
  throw Error(
    `Cannot resume ${path}. Preserve the file and restore a compatible demo backup.`,
  );
}

export function saveDemo(path: string, state: Wallets | Trade) {
  writePrivateJson(path, state);
}
