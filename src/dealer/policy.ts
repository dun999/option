import type { Data } from "../market-data";
import { cents, deviation, FIRM_SECONDS, volatilityUntil } from "../pricing";
import {
  fmt,
  other,
  parseTrade,
  pot,
  random,
  tickers,
  units,
  type Side,
  type Terms,
} from "../protocol";
import { allowed, isMarketOpen } from "../ticket";
import type { Profile } from "./profile";
import { holding, price, type Holding, type Quote } from "./risk";

// The gap before expiry leaves time to use a quote on the ledger.
const CLOSING_MARGIN_SECONDS = 60;
// Trades settle at the oracle's price. A live price far from it means that one
// of the two is wrong.
const MAX_DISAGREEMENT = 0.02;

// The message is safe to show to the customer. Anything else thrown while
// quoting is an internal failure and stays in the dealer's log.
export class Refusal extends Error {}

export type Market = {
  data: Data;
  // Prices newer than the oracle's, where a market has one.
  live: Record<string, number>;
  time: number;
};

function look({ data, live, time }: Market, terms: Terms): Quote {
  const { market, expiry } = parseTrade(terms);
  const ticker = tickers[market];
  const observed = data.series[ticker]?.at(-1);
  if (!observed || !allowed(data, market, time))
    throw new Refusal(`${ticker} has no recent price. Try another market.`);
  const volatility = data.volatility?.[ticker];
  if (!volatility)
    throw new Refusal(`${ticker} has no volatility data right now.`);

  const seconds = Math.floor(time / 1000);
  if (expiry - seconds < FIRM_SECONDS + CLOSING_MARGIN_SECONDS)
    throw new Refusal("That expiry is too close.");
  const [observedAt, spot] = observed;
  const current = live[ticker];
  if (current) {
    if (Math.abs(current / spot - 1) > MAX_DISAGREEMENT)
      throw new Refusal(`${ticker} is moving too fast. Retry in a minute.`);
    return { spots: [current], volatility, time: seconds };
  }
  // Without a live price, assume it moved since the oracle's observation.
  const age = (time - observedAt) / 1000;
  const move = Math.exp(deviation(volatilityUntil(volatility, age), age));
  return { spots: [spot / move, spot * move], volatility, time: seconds };
}

type Book = (market: number) => Holding[];

function dealerPrice(
  profile: Profile,
  book: Book,
  terms: Terms,
  sign: 1 | -1,
  quote: Quote,
) {
  const { market } = parseTrade(terms);
  const option = { ...holding(terms, 0), sign };
  const value = price(profile, book(market), option, quote);
  if (value === undefined)
    throw new Refusal(
      `This dealer has reached its limit for ${tickers[market]}.`,
    );
  // Nothing is free, however unlikely it is to pay.
  return sign === 1 ? cents(value, false) : cents(Math.max(value, 0.01), true);
}

// Return the customer's trade with the dealer's premium, salt and deadline.
export function priceOpening(
  profile: Profile,
  book: Book,
  request: Terms,
  side: Side,
  market: Market,
): Terms {
  const quote = look(market, request);
  const trade = parseTrade(request);
  const ticker = tickers[trade.market];
  // Rounding up to the next five minutes can pass the nominal limit slightly.
  if (trade.expiry - quote.time > profile.maxDays * 86_400 + 600)
    throw new Refusal(`This dealer quotes up to ${profile.maxDays} days.`);
  if (!isMarketOpen(trade.market, new Date(trade.expiry * 1000)))
    throw new Refusal(`${ticker} is closed at that expiry.`);
  if (BigInt(trade.cap) > BigInt(units(profile.maxCap)))
    throw new Refusal(`This dealer covers payouts up to $${profile.maxCap}.`);
  const moneyness = fmt(trade.strike) / quote.spots[0];
  if (moneyness < 0.5 || moneyness > 2)
    throw new Refusal("Choose a strike between half and twice the price.");

  // The dealer takes the other side: it sells to a buyer and buys from a
  // seller.
  const premium = dealerPrice(
    profile,
    book,
    request,
    other(side) === 0 ? 1 : -1,
    quote,
  );
  if (BigInt(premium) >= BigInt(trade.cap))
    throw new Refusal(
      "The premium would reach the payout cap. Raise the cap or move the strike.",
    );
  if (premium === "0")
    throw new Refusal(
      "This option is worth less than a cent. Move the strike closer.",
    );
  const t = [...request.t];
  t[4] = premium;
  t[8] = random();
  return { t, expiry: trade.expiry, deadline: quote.time + FIRM_SECONDS };
}

// What the dealer pays the holder of one side to leave. A buyer sells the
// option back. A seller pays to be rid of it and gets the rest of the money in
// the trade.
export function priceExit(
  profile: Profile,
  book: Book,
  terms: Terms,
  side: Side,
  market: Market,
) {
  const quote = look(market, terms);
  const option = dealerPrice(profile, book, terms, side === 0 ? 1 : -1, quote);
  const amount = side === 0 ? BigInt(option) : pot(terms) - BigInt(option);
  if (amount <= 0n)
    throw new Refusal("This position is worth less than a cent right now.");
  if (amount >= pot(terms))
    throw new Refusal("This position is certain to pay in full. Hold it.");
  return { amount: String(amount), until: quote.time + FIRM_SECONDS };
}
