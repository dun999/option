import { reply, request } from "../privacy";
import {
  fund,
  key,
  now,
  other,
  parseTrade,
  PRICE_LIMIT,
  random,
  settle,
  stake,
  STATUS,
  tradeId,
  type Side,
  type Terms,
} from "../protocol";
import type { Deal, Offer, Request, State } from "./model";
import type { Choose, Client } from "./notes";

// Ask for a price as the buyer (side 0) or the seller (side 1) of an option.
export const askToOpen = (state: State, draft: Terms, side: Side) =>
  request(state, "open", side, draft);

const withKey = (terms: Terms, side: Side, key: string): Terms => {
  const t = [...terms.t];
  t[6 + side] = key;
  return { ...terms, t };
};

// Answer somebody's request from the other side, with collateral behind it.
export async function quoteOpening(
  { prove }: Pick<Client, "prove">,
  state: State,
  asked: Request,
  draft: Terms,
  choose: Choose,
) {
  const side = other(asked.side);
  const secret = random();
  const terms = withKey(
    withKey(draft, asked.side, asked.id),
    side,
    key(secret),
  );
  const { notes, tree } = await choose(stake(terms, side));
  const { proof, change } = await fund(prove, terms, side, notes, tree);
  const offer: Offer = { kind: "open", side: asked.side, terms, proof };
  const deal: Deal = {
    terms,
    side,
    secret,
    status: STATUS.unknown,
    inputs: notes,
    change,
    until: terms.deadline,
    exits: [],
  };
  return {
    code: await reply(asked, offer),
    state: { ...state, deals: [deal, ...state.deals] },
  };
}

export async function prepareOpening(
  { prove }: Pick<Client, "prove">,
  state: State,
  { terms, side, proof: theirs }: Offer,
  choose: Choose,
): Promise<Deal> {
  const id = tradeId(terms);
  if (state.deals.some((deal) => tradeId(deal.terms) === id))
    throw Error("Already saved. Check Portfolio and sync before you retry.");
  const pending = state.requests[terms.t[6 + side]];
  if (!pending) throw Error("This offer is for another vault.");
  const { notes, tree } = await choose(stake(terms, side));
  const { change, proof } = await fund(prove, terms, side, notes, tree);
  return {
    terms,
    side,
    secret: pending.secret,
    status: STATUS.unknown,
    inputs: notes,
    change,
    until: terms.deadline,
    opening: side === 0 ? [proof, theirs] : [theirs, proof],
    exits: [],
  };
}

export async function openPosition(
  { relay, ledger }: Pick<Client, "relay" | "ledger">,
  state: State,
  candidate: Deal,
  retry = false,
): Promise<State> {
  // Use the saved proof pair even when the caller held an older snapshot.
  const id = tradeId(candidate.terms);
  const deal = state.deals.find((item) => tradeId(item.terms) === id);
  if (!deal?.opening) throw Error("Missing saved opening");
  if (deal.status !== STATUS.unknown) return state;
  if (deal.until <= now()) throw Error("Quote expired");
  if (retry && (await ledger.status(id)) !== STATUS.unknown) return state;
  const hash = await relay("open", ...deal.opening);
  return {
    ...state,
    deals: state.deals.map((item) =>
      item === deal ? { ...item, hash } : item,
    ),
  };
}

export async function settlePosition(
  { prove, relay, ledger }: Client,
  { terms }: Pick<Deal, "terms">,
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
