import {
  commitment,
  nf,
  now,
  other,
  outcome,
  parseTrade,
  payoutSalt,
  STATUS,
  tradeId,
  withHolder,
  type Note,
} from "../protocol";
import type { NoteTree } from "../tree";
import { ledger, type Ledger } from "./ledger";
import { isOver, type Deal, type State } from "./model";

// Notes behind an offer somebody can still accept. Spending one elsewhere would
// break the offer, and offering it twice would break one of the two.
export function reservedInputs(deals: Deal[]) {
  const time = now();
  return new Set(
    deals
      .filter((deal) => deal.status === STATUS.unknown && deal.until > time)
      .flatMap((deal) => deal.inputs.map(commitment)),
  );
}

// The other side can change hands any number of times, and each time the trade
// gets a new ID. Follow it to where this position stands now.
async function follow(deal: Deal, source: Ledger): Promise<Deal> {
  let current = deal;
  for (;;) {
    const id = tradeId(current.terms);
    const status = await source.status(id);
    if (status !== STATUS.transferred) return { ...current, status };
    const holder = await source.holder(id);
    const terms = withHolder(current.terms, other(current.side), holder);
    if ((await source.status(tradeId(terms))) === STATUS.unknown)
      return { ...current, status };
    // Consents to end the former trade say nothing about this one.
    current = { ...current, terms, exits: [] };
  }
}

// What a finished position paid. Its note is on the ledger, or this read came
// from a server that is behind.
function payout(
  deal: Deal,
  tree: NoteTree,
  prices?: bigint[],
): { note: Note; price?: string } {
  const { terms, side, secret, status, exits } = deal;
  if (status === STATUS.settled && prices) {
    const price = String(prices[parseTrade(terms).market]);
    const value = outcome(terms, price, side);
    return { price, note: { secret, salt: payoutSalt(terms), value } };
  }
  const exit = exits.find(({ note }) => tree.has(commitment(note)));
  if (!exit) throw Error("The ledger is still updating. Sync again.");
  return { note: exit.note };
}

// Never publish half a sync. Build a new snapshot and commit it only after
// every status, settlement price and note was read.
export async function syncVault(state: State, source: Ledger = ledger) {
  const deals = await inBatches(state.deals, (deal) =>
    isOver(deal) ? deal : follow(deal, source),
  );
  const expiries = new Set(
    deals
      .filter((deal) => deal.status === STATUS.settled && !deal.received)
      .map((deal) => deal.terms.expiry),
  );
  const batches = new Map(
    await inBatches(
      [...expiries],
      async (expiry) => [expiry, await source.prices(expiry)] as const,
    ),
  );
  // Read the notes last, so they include everything those trades created.
  const { tree, nullifiers } = await source.notes();

  const notes = new Map(state.notes.map((note) => [commitment(note), note]));
  const add = (note: Note) => notes.set(commitment(note), note);
  const finished = deals.map((deal) => {
    if (deal.status !== STATUS.unknown) add(deal.change);
    if (!isOver(deal) || deal.received !== undefined) return deal;
    const { price, note } = payout(deal, tree, batches.get(deal.terms.expiry));
    add(note);
    return { ...deal, ...(price && { price }), received: note.value };
  });

  // Keep every note for recovery, but only offer ones that can be spent now.
  const reserved = reservedInputs(finished);
  const available = [...notes]
    .filter(
      ([id, note]) =>
        note.value !== "0" &&
        tree.has(id) &&
        !reserved.has(id) &&
        !nullifiers.has(nf(note)),
    )
    .map(([, note]) => note);
  return {
    state: { ...state, deals: finished, notes: [...notes.values()] },
    available,
    tree,
    nullifiers,
  };
}

// Large backups must not start hundreds of requests at once.
async function inBatches<T, R>(items: T[], run: (item: T) => R | Promise<R>) {
  const results: R[] = [];
  const size = 6;
  for (let start = 0; start < items.length; start += size)
    results.push(
      ...(await Promise.all(items.slice(start, start + size).map(run))),
    );
  return results;
}
