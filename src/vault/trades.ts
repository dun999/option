import { request, offer } from "../privacy";
import {
  fund,
  now,
  parseTrade,
  random,
  key,
  tradeId,
  settle,
  PRICE_LIMIT,
  type Terms,
  type Note,
  type Prove,
} from "../protocol";
import type { Relay } from "./relay-client";
import type { State, Deal, RequestData, Offer } from "./model";
import type { Ledger } from "./sync";

type ChooseNote = (minimum: string) => Promise<Note>;

// The browser and the dealer run the same trade steps with their own prover
// and route to the fee sponsor.
export type Client = {
  prove: Prove;
  recent: () => Promise<string[]>;
  relay: Relay;
  ledger: Pick<Ledger, "status" | "prices">;
};

export async function prepareQuote(
  { prove, recent }: Client,
  state: State,
  draft: Terms,
  invitation: RequestData | undefined,
  choose: ChooseNote,
) {
  if (!invitation) return request(state, draft);
  if (now() >= invitation.terms.deadline) throw Error("Request expired");
  const secret = random();
  const terms = { ...draft, t: [...draft.t] };
  terms.t[6] = parseTrade(invitation.terms).buyerKey;
  terms.t[7] = key(secret);
  const input = await choose(parseTrade(terms).cap);
  const { proof, change } = await fund(prove, terms, 1, input, await recent());
  const code = await offer(invitation, { terms, proof });
  const deal: Deal = { terms, secret, change, input, status: 0, side: 1 };
  return { code, state: { ...state, deals: [deal, ...state.deals] } };
}

export async function prepareOpening(
  { prove, recent }: Client,
  state: State,
  reply: Offer,
  choose: ChooseNote,
): Promise<Deal> {
  const { terms, proof: seller } = reply;
  const trade = parseTrade(terms);
  const id = tradeId(terms);
  if (state.deals.some((deal) => tradeId(deal.terms) === id))
    throw Error("Already saved. Check Portfolio and sync before retrying.");
  const request = state.requests[trade.buyerKey];
  if (!request) throw Error("Unexpected quote");
  const input = await choose(trade.premium);
  const { change, proof } = await fund(prove, terms, 0, input, await recent());
  return {
    terms,
    side: 0,
    secret: request.secret,
    change,
    input,
    status: 0,
    retry: [proof, seller],
  };
}

export async function openPosition(
  { relay, ledger }: Client,
  state: State,
  candidate: Deal,
  retry = false,
) {
  // Use the saved proof pair even when the caller held an older snapshot.
  const id = tradeId(candidate.terms);
  const deal = state.deals.find((item) => tradeId(item.terms) === id);
  if (!deal?.retry) throw Error("Missing saved opening");
  if (deal.status !== 0) return state;
  if (deal.terms.deadline <= now()) throw Error("Quote expired");
  if (retry && (await ledger.status(id)) !== 0) return state;
  const hash = await relay("open", ...deal.retry);
  return {
    ...state,
    deals: state.deals.map((item) =>
      item === deal ? { ...item, hash } : item,
    ),
  };
}

export async function settlePosition(
  { prove, relay, ledger }: Client,
  { terms }: Deal,
  onProving: () => void = () => {},
) {
  const { market, expiry } = parseTrade(terms);
  let prices = await ledger.prices(expiry);
  if (prices[market] >= PRICE_LIMIT) {
    await relay("sample", expiry);
    prices = await ledger.prices(expiry);
  }
  onProving();
  const proof = await settle(prove, terms, prices.map(String));
  await relay("settle", proof);
}
