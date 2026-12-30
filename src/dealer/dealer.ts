import type { Data } from "../market-data";
import { unpack } from "../privacy";
import { commitment, newNote, parseTrade, tradeId, units } from "../protocol";
import type { Note } from "../protocol";
import type { RequestData, State } from "../vault/model";
import { coveringNote, type syncVault } from "../vault/sync";
import { prepareQuote, settlePosition, type Client } from "../vault/trades";
import { MAX_CAP_USD, priceRequest, Refusal } from "./policy";

const NOTE_VALUE = units(MAX_CAP_USD);
const INVENTORY = 5;
const PUBLISH_DELAY_SECONDS = 45;
const FIRST_RETRY_SECONDS = 60;
const MAX_RETRY_SECONDS = 600;
// Keep an unopened offer until no ledger clock could still accept it.
const EXPIRED_OFFER_GRACE_SECONDS = 60;

type Account = {
  address: string;
  balance: () => Promise<bigint>;
  faucet: () => Promise<unknown>;
  deposit: (note: Note) => Promise<unknown>;
};
type Dependencies = {
  account: Account;
  client: Client;
  sync: (state: State) => ReturnType<typeof syncVault>;
  markets: () => Promise<Data>;
  store: { load: () => State | undefined; save: (state: State) => void };
  now: () => number;
  log: (...message: unknown[]) => void;
};
export type Dealer = ReturnType<typeof createDealer>;

// A dealer runs for a long time. Once a sync has moved a trade's change and
// payout into the notes, neither the finished trade nor its input is needed.
export function compact(state: State, time: number): State {
  const spent = new Set(
    state.deals
      .filter((deal) => deal.status !== 0)
      .map((deal) => commitment(deal.input)),
  );
  return {
    ...state,
    deals: state.deals.filter(
      ({ status, terms }) =>
        status === 1 ||
        (status === 0 && terms.deadline + EXPIRED_OFFER_GRACE_SECONDS > time),
    ),
    notes: state.notes.filter(
      (note) => note.value !== "0" && !spent.has(commitment(note)),
    ),
  };
}

export function createDealer(dependencies: Dependencies) {
  const { account, client, sync, markets, store, now, log } = dependencies;
  let state: State = store.load() ?? {
    address: account.address,
    notes: [],
    deals: [],
    requests: {},
    links: [],
  };
  let available: Note[] = [];
  let queue: Promise<unknown> = Promise.resolve();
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
  async function refresh() {
    // Judge age by the time before the reads. A slow sync must not drop an
    // offer that was accepted while it ran.
    const time = now();
    const synced = await sync(state);
    save(compact(synced.state, time));
    available = synced.available;
  }
  const covering = () =>
    available.filter((note) => BigInt(note.value) >= BigInt(NOTE_VALUE)).length;

  async function readRequest(code: string): Promise<RequestData> {
    const message = await unpack(state, code).catch(() => undefined);
    if (!message || !("req" in message))
      throw new Refusal("The dealer could not read this request.");
    return message.req;
  }

  function quote(code: string) {
    return exclusive(async () => {
      const request = await readRequest(code);
      const terms = priceRequest(request.terms, await markets(), now() * 1000);
      await refresh();
      const note = coveringNote(available, parseTrade(terms).cap);
      if (!note)
        throw new Refusal(
          "The dealer is adding collateral. Try again in a minute.",
        );
      const offer = await prepareQuote(
        client,
        state,
        terms,
        request,
        async () => note,
      );
      // Save the seller's secrets before the buyer can use the offer.
      save(offer.state);
      return offer.code;
    });
  }

  async function settleDue() {
    const open = state.deals.filter((deal) => deal.status === 1);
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
        // The buyer may have settled first, or the price may still be pending.
        // The next sync finds out which.
        log("Settlement not confirmed yet");
      }
    }
    for (const id of settlements.keys())
      if (!open.some((deal) => tradeId(deal.terms) === id))
        settlements.delete(id);
  }

  async function restock() {
    for (let missing = INVENTORY - covering(); missing > 0; missing--) {
      if ((await account.balance()) < BigInt(NOTE_VALUE))
        await account.faucet();
      const note = newNote(NOTE_VALUE);
      await exclusive(async () =>
        save({ ...state, notes: [...state.notes, note] }),
      );
      await account.deposit(note);
      log("Added collateral");
    }
  }

  async function maintain() {
    await exclusive(refresh);
    await settleDue();
    await restock();
  }

  return { quote, maintain };
}
