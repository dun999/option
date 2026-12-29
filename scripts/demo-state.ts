import { isRecord } from "../src/validation";
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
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
  commitment,
  nf,
  units,
  type Note,
  type Proof,
  type Terms,
} from "../src/protocol";

export type Product = "call" | "put";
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
  const notes = value.notes;
  return (
    trade.market === 0 &&
    trade.put === (kind === "put") &&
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
  // Write beside the destination so an interrupted write leaves the previous
  // checkpoint intact, even on the first run after a restart.
  const temporary = path + "." + randomUUID() + ".tmp";
  writeFileSync(temporary, JSON.stringify(state), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(temporary, path);
}
