import { unpack } from "../privacy";
import {
  commitment,
  newNote,
  nf,
  other,
  parseTrade,
  STATUS,
  total,
  tradeId,
  units,
  type Note,
} from "../protocol";
import type { NoteTree } from "../tree";
import { findOpen } from "../vault/bids";
import { bidToClose, bidToTakeOver } from "../vault/exits";
import { emptyVault, isOver, type Request, type State } from "../vault/model";
import { covering, reissue, type Client } from "../vault/notes";
import { syncVault } from "../vault/sync";
import { quoteOpening, settlePosition } from "../vault/trades";
import { priceExit, priceOpening, Refusal, type Market } from "./policy";
import type { Profile } from "./profile";
import { holding } from "./risk";

// Every quote reserves whole notes, so keep a few that can each cover one.
const INVENTORY = 4;
const PUBLISH_DELAY_SECONDS = 45;
const FIRST_RETRY_SECONDS = 60;
const MAX_RETRY_SECONDS = 600;
// Keep an unused offer until no ledger clock could still accept it.
const EXPIRED_OFFER_GRACE_SECONDS = 60;
// Public dollars worth a transaction to bring back into the vault.
const MIN_DEPOSIT = BigInt(units(10));

type Account = {
  address: string;
  // Public dollars, in micro-units.
  balance: () => Promise<bigint>;
  deposit: (note: Note) => Promise<unknown>;
};
type Dependencies = {
  profile: Profile;
  account: Account;
  client: Client;
  market: () => Promise<Market>;
  store: { load: () => State | undefined; save: (state: State) => void };
  now: () => number;
  log: (...message: unknown[]) => void;
};
export type Dealer = ReturnType<typeof createDealer>;

// A dealer runs for a long time. Forget finished trades, offers nobody can use
// any more, and notes that are spent.
export function compact(
  state: State,
  nullifiers: Set<string>,
  time: number,
): State {
  return {
    ...state,
    deals: state.deals
      .filter(
        (deal) =>
          deal.status === STATUS.open ||
          (!isOver(deal) && deal.until + EXPIRED_OFFER_GRACE_SECONDS > time),
      )
      .map((deal) => ({
        ...deal,
        exits: deal.exits.filter(
          ({ until }) => until + EXPIRED_OFFER_GRACE_SECONDS > time,
        ),
      })),
    notes: state.notes.filter(
      (note) => note.value !== "0" && !nullifiers.has(nf(note)),
    ),
  };
}

// Notes to split or join so that several quotes can run at once, or nothing.
export function planNotes(notes: Note[], tree: NoteTree, size: bigint) {
  const large = notes.filter((note) => BigInt(note.value) >= size);
  if (large.length >= INVENTORY) return;
  const biggest = large.toSorted((a, b) =>
    BigInt(a.value) < BigInt(b.value) ? 1 : -1,
  )[0];
  if (biggest && BigInt(biggest.value) >= 2n * size) {
    const half = BigInt(biggest.value) / 2n;
    return {
      notes: [biggest],
      values: [half, BigInt(biggest.value) - half] as [bigint, bigint],
    };
  }
  const small = notes.filter((note) => BigInt(note.value) < size);
  const generation = tree.generation(commitment(small[0] ?? newNote("0")));
  const pair = small
    .filter((note) => tree.generation(commitment(note)) === generation)
    .slice(0, 2);
  if (pair.length === 2)
    return { notes: pair, values: [total(pair), 0n] as [bigint, bigint] };
  return undefined;
}

export function createDealer(dependencies: Dependencies) {
  const { profile, account, client, market, store, now, log } = dependencies;
  const noteSize = BigInt(units(profile.maxCap));
  let state: State = store.load() ?? emptyVault(account.address);
  let available: Note[] = [];
  let tree: NoteTree;
  let queue: Promise<unknown> = Promise.resolve();
  // Notes inside a transaction of the dealer's own.
  const moving = new Set<string>();
  const settlements = new Map<string, { at: number; delay: number }>();

  // Two quotes must never reserve the same note. Run every read and write of
  // the saved state in order, without holding up quotes during transactions.
  function exclusive<T>(job: () => Promise<T>): Promise<T> {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  }
  function save(next: State) {
    store.save(next);
    state = next;
  }
  const addNotes = (notes: Note[]) =>
    exclusive(async () =>
      save({ ...state, notes: [...state.notes, ...notes] }),
    );
  async function refresh() {
    // Judge age by the time before the reads. A slow sync must not drop an
    // offer that was accepted while it ran.
    const time = now();
    const synced = await syncVault(state, client.ledger);
    save(compact(synced.state, synced.nullifiers, time));
    ({ tree } = synced);
    available = synced.available.filter(
      (note) => !moving.has(commitment(note)),
    );
  }

  async function choose(minimum: string) {
    const notes = covering(available, BigInt(minimum), tree);
    if (!notes)
      throw new Refusal("This dealer's money is in use. Try again shortly.");
    return { notes, tree };
  }

  // Quotes that nobody has accepted yet are not in the book. Otherwise anyone
  // could move the price by asking for quotes.
  const book = (index: number) =>
    state.deals
      .filter(
        ({ status, terms }) =>
          status === STATUS.open &&
          terms.expiry > now() &&
          parseTrade(terms).market === index,
      )
      .map(({ terms, side }) => holding(terms, side));

  async function bid(asked: Request) {
    const { terms, side } = asked;
    if ((await client.ledger.status(tradeId(terms))) !== STATUS.open)
      throw new Refusal("This position is not open.");
    const { amount, until } = priceExit(
      profile,
      book,
      terms,
      side,
      await market(),
    );
    if (findOpen(state, terms, other(side)))
      return bidToClose(client, state, asked, amount, until);
    if (BigInt(amount) > noteSize)
      throw new Refusal(
        `This dealer pays up to $${profile.maxCap} for a position.`,
      );
    return bidToTakeOver(client, state, asked, amount, until, choose);
  }

  async function readRequest(code: string) {
    const message = await unpack(state, code).catch(() => undefined);
    if (!message || !("request" in message))
      throw new Refusal("The dealer could not read this request.");
    return message.request;
  }

  async function quote(code: string) {
    const asked = await readRequest(code);
    return exclusive(async () => {
      await refresh();
      const answer =
        asked.kind === "exit"
          ? await bid(asked)
          : await quoteOpening(
              client,
              state,
              asked,
              priceOpening(
                profile,
                book,
                asked.terms,
                asked.side,
                await market(),
              ),
              choose,
            );
      // Save the dealer's secrets before anybody can use the offer.
      save(answer.state);
      return answer.code;
    });
  }

  async function settleDue() {
    const open = state.deals.filter((deal) => deal.status === STATUS.open);
    for (const deal of open) {
      const id = tradeId(deal.terms);
      const { at, delay } = settlements.get(id) ?? {
        at: deal.terms.expiry + PUBLISH_DELAY_SECONDS,
        delay: FIRST_RETRY_SECONDS,
      };
      if (now() < at) continue;
      settlements.set(id, {
        at: now() + delay,
        delay: Math.min(delay * 2, MAX_RETRY_SECONDS),
      });
      try {
        await settlePosition(client, deal);
        log("Settled a position");
      } catch {
        // The other trader may have settled first, or the price may still be
        // pending. The next sync finds out which.
        log("Settlement not confirmed yet");
      }
    }
    for (const id of settlements.keys())
      if (!open.some((deal) => tradeId(deal.terms) === id))
        settlements.delete(id);
  }

  async function deposit() {
    const balance = await account.balance();
    if (balance < MIN_DEPOSIT) return;
    const note = newNote(String(balance));
    await addNotes([note]);
    await account.deposit(note);
    log("Moved public dollars into the vault");
  }

  async function arrangeNotes() {
    const plan = await exclusive(async () => {
      const plan = planNotes(available, tree, noteSize);
      const ids = new Set(plan?.notes.map(commitment));
      for (const id of ids) moving.add(id);
      available = available.filter((note) => !ids.has(commitment(note)));
      return plan;
    });
    if (!plan) return;
    try {
      const funds = { notes: plan.notes, tree };
      await reissue(client, { addNotes }, funds, plan.values);
      log(plan.notes.length === 1 ? "Split a note" : "Joined two notes");
    } finally {
      for (const note of plan.notes) moving.delete(commitment(note));
    }
  }

  async function maintain() {
    await exclusive(refresh);
    await settleDue();
    await deposit();
    await arrangeNotes();
  }

  return { quote, maintain, ready: () => available.length > 0 };
}
