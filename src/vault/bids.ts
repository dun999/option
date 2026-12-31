import {
  matchesClosing,
  now,
  other,
  outputCommitment,
  pot,
  saleContext,
  STATUS,
  tradeId,
  withHolder,
  type Side,
  type Terms,
} from "../protocol";
import type { Bid, State } from "./model";

export function findOpen(state: State, terms: Terms, side: Side) {
  const id = tradeId(terms);
  return state.deals.find(
    (deal) =>
      deal.status === STATUS.open &&
      deal.side === side &&
      tradeId(deal.terms) === id,
  );
}

// The circuit pays the buyer first, and the seller the rest.
export const buyerPayout = (terms: Terms, side: Side, price: string) =>
  side === 0 ? price : String(pot(terms) - BigInt(price));

// Compare a bid with the position it is for. The contract checks the proof, but
// only the holder can tell whether it pays them what the bid says.
export async function isFairBid(id: string, bid: Bid) {
  const { terms, side, price, until, proof, buyer } = bid;
  if (until <= now() || BigInt(price) <= 0n || BigInt(price) >= pot(terms))
    return false;
  if (!buyer) {
    const payout = buyerPayout(terms, side, price);
    return matchesClosing(proof, terms, other(side), payout, until);
  }
  const next = tradeId(withHolder(terms, side, buyer.holder));
  const [first, second] = await saleContext(next, until);
  const payment = { owner: id, salt: buyer.salt, value: price };
  return (
    proof.s[2] === outputCommitment(payment) &&
    proof.s[5] === "0" &&
    proof.s[6] === first &&
    proof.s[7] === second
  );
}
