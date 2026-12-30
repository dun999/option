import { calls, read } from "../chain";
import {
  commitment,
  nf,
  now,
  outcome,
  parseTrade,
  payoutSalt,
  tradeId,
  type Note,
} from "../protocol";
import type { Deal, State } from "./model";

export const ledger = {
  status: (id: string) => read(calls.status(id)),
  prices: (expiry: number) => read(calls.batch(expiry)),
  unspent: (id: string, nullifier: string) => read(calls.note(id, nullifier)),
};
export type Ledger = typeof ledger;

export function reservedInputs(deals: Deal[]) {
  const timestamp = now();
  return new Set(
    deals
      .filter((deal) => deal.status === 0 && deal.terms.deadline > timestamp)
      .map((deal) => commitment(deal.input)),
  );
}

// Never publish half a sync. Build a new snapshot and commit it only after
// every status, settlement price, and note read succeeded.
export async function syncVault(state: State, source: Ledger = ledger) {
  const deals: Deal[] = [];
  const notes = new Map(state.notes.map((note) => [commitment(note), note]));
  const batches = new Map<number, bigint[]>();

  for (const deal of state.deals) {
    const { terms, side, change, secret } = deal;
    const status = await source.status(tradeId(terms));
    const next = { ...deal, status };
    delete next.price;
    if (status !== 0) notes.set(commitment(change), change);
    if (status === 2) {
      const { market, expiry } = parseTrade(terms);
      let prices = batches.get(expiry);
      if (!prices) {
        prices = await source.prices(expiry);
        batches.set(expiry, prices);
      }
      const price = String(prices[market]);
      const payout = {
        secret,
        salt: payoutSalt(terms),
        value: outcome(terms, price, side),
      };
      notes.set(commitment(payout), payout);
      next.price = price;
    }
    deals.push(next);
  }

  // Keep the full note history for recovery, but only offer unspent,
  // unreserved notes to the user. Bound concurrent RPCs for large backups.
  const reserved = reservedInputs(deals);
  const candidates = [...notes].filter(
    ([id, note]) => note.value !== "0" && !reserved.has(id),
  );
  const available: Note[] = [];
  const batchSize = 6;
  for (let i = 0; i < candidates.length; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const valid = await Promise.all(
      batch.map(([id, note]) => source.unspent(id, nf(note))),
    );
    batch.forEach(([, note], index) => {
      if (valid[index]) available.push(note);
    });
  }
  return { state: { ...state, deals, notes: [...notes.values()] }, available };
}

export function coveringNote(available: Note[], minimum: string) {
  let best: Note | undefined;
  const target = BigInt(minimum);
  for (const note of available) {
    const amount = BigInt(note.value);
    if (amount >= target && (!best || amount < BigInt(best.value))) best = note;
  }
  return best;
}
