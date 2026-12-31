import { reply, request } from "../privacy";
import {
  agreeToClose,
  commitment,
  handOver,
  key,
  newNote,
  newSalt,
  other,
  output,
  payoutSalt,
  pot,
  random,
  saleContext,
  spend,
  STATUS,
  total,
  tradeId,
  withHolder,
} from "../protocol";
import { buyerPayout, findOpen } from "./bids";
import type { Bid, Deal, Request, State } from "./model";
import type { Choose, Client } from "./notes";
import type { RelayCommand } from "./relay-client";

// Leave a position before it expires. Prices are always what the holder who
// leaves receives, on either side of the trade.
export const askToLeave = (state: State, { terms, side }: Deal) =>
  request(state, "exit", side, terms);

const withExit = (state: State, deal: Deal, exit: Deal["exits"][number]) => ({
  ...state,
  deals: state.deals.map((item) =>
    item === deal ? { ...item, exits: [...item.exits, exit] } : item,
  ),
});

function assertPrice({ terms }: Request, price: string) {
  if (BigInt(price) <= 0n || BigInt(price) >= pot(terms))
    throw Error("The price must be below everything paid into the trade.");
}

// The other trader ends the trade by agreeing on how to share the money in it.
export async function bidToClose(
  { prove }: Pick<Client, "prove">,
  state: State,
  asked: Request,
  price: string,
  until: number,
) {
  assertPrice(asked, price);
  const { terms, side } = asked;
  const deal = findOpen(state, terms, other(side));
  if (!deal) throw Error("This vault does not hold the other side.");
  const { secret } = deal;
  const payout = buyerPayout(terms, side, price);
  const proof = await agreeToClose(
    prove,
    terms,
    deal.side,
    secret,
    payout,
    until,
  );
  const value = String(pot(terms) - BigInt(price));
  const note = { secret, salt: payoutSalt(terms), value };
  return {
    code: await reply(asked, {
      kind: "exit",
      side,
      terms,
      price,
      until,
      proof,
    }),
    state: withExit(state, deal, { until, note }),
  };
}

// Anybody else pays for the position and becomes its new holder.
export async function bidToTakeOver(
  { prove }: Pick<Client, "prove">,
  state: State,
  asked: Request,
  price: string,
  until: number,
  choose: Choose,
) {
  assertPrice(asked, price);
  const { terms, side } = asked;
  const secret = random();
  const holder = key(secret);
  const next = withHolder(terms, side, holder);
  const { notes, tree } = await choose(price);
  const change = newNote(String(total(notes) - BigInt(price)));
  const salt = newSalt();
  const proof = await spend(
    prove,
    notes,
    tree,
    0n,
    await saleContext(tradeId(next), until),
    [{ owner: asked.id, salt, value: price }, output(change)],
  );
  const deal: Deal = {
    terms: next,
    side,
    secret,
    status: STATUS.unknown,
    inputs: notes,
    change,
    until,
    exits: [],
  };
  return {
    code: await reply(asked, {
      kind: "exit",
      side,
      terms,
      price,
      until,
      proof,
      buyer: { holder, salt },
    }),
    state: { ...state, deals: [deal, ...state.deals] },
  };
}

// Consent to a bid. Save the returned state before sending the command.
export async function acceptBid(
  { prove }: Pick<Client, "prove">,
  state: State,
  id: string,
  bid: Bid,
): Promise<{ state: State; command: RelayCommand }> {
  const { terms, side, price, until, proof: theirs, buyer } = bid;
  const deal = findOpen(state, terms, side);
  if (!deal) throw Error("This position is no longer open. Sync the vault.");
  const { secret } = deal;
  if (!buyer) {
    const payout = buyerPayout(terms, side, price);
    const ours = await agreeToClose(prove, terms, side, secret, payout, until);
    const note = { secret, salt: payoutSalt(terms), value: price };
    return {
      state: withExit(state, deal, { until, note }),
      command: side === 0 ? ["close", ours, theirs] : ["close", theirs, ours],
    };
  }
  const pending = state.requests[id];
  if (!pending) throw Error("This bid is for another vault.");
  const note = { secret: pending.secret, salt: buyer.salt, value: price };
  const ours = await handOver(
    prove,
    terms,
    side,
    secret,
    buyer.holder,
    commitment(note),
    until,
  );
  return {
    state: withExit(state, deal, { until, note }),
    command: ["transfer", ours, theirs],
  };
}
