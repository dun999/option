import type { Data } from "../market-data";
import { dealerPremium } from "../pricing";
import {
  fmt,
  parseTrade,
  random,
  tickers,
  units,
  type Terms,
} from "../protocol";
import { allowed, isMarketOpen } from "../ticket";

// The most the dealer can lose on one trade, and how long it is exposed.
export const MAX_CAP_USD = 1000;
export const MAX_DAYS = 7;
// A firm quote is a free option for the buyer, so keep it short. The gap before
// expiry leaves time to open the position on the ledger.
export const FIRM_SECONDS = 120;
const OPENING_MARGIN_SECONDS = 60;

// The message is safe to show to the buyer. Anything else thrown while quoting
// is an internal failure and stays in the dealer's log.
export class Refusal extends Error {}

// Return the buyer's trade with the dealer's own premium, salt and deadline.
export function priceRequest(request: Terms, data: Data, time: number): Terms {
  const trade = parseTrade(request);
  const ticker = tickers[trade.market];
  const points = data.series[ticker] ?? [];
  const spot = points.at(-1)?.[1];
  if (!spot || !allowed(data, trade.market, time))
    throw new Refusal(`${ticker} has no recent price. Try another market.`);

  const seconds = Math.floor(time / 1000);
  const remaining = trade.expiry - seconds;
  if (remaining < FIRM_SECONDS + OPENING_MARGIN_SECONDS)
    throw new Refusal("That expiry is too close. Request a new quote.");
  // Rounding up to the next five minutes can pass the nominal limit slightly.
  if (remaining > MAX_DAYS * 86_400 + 600)
    throw new Refusal(`The dealer quotes up to ${MAX_DAYS} days.`);
  if (!isMarketOpen(trade.market, new Date(trade.expiry * 1000)))
    throw new Refusal(`${ticker} is closed at that expiry.`);
  if (BigInt(trade.cap) > BigInt(units(MAX_CAP_USD)))
    throw new Refusal(`The dealer covers payouts up to $${MAX_CAP_USD}.`);
  const moneyness = fmt(trade.strike) / spot;
  if (moneyness < 0.5 || moneyness > 2)
    throw new Refusal("Choose a strike between half and twice the price.");

  const premium = dealerPremium(trade.market, trade, points, remaining);
  if (BigInt(premium) >= BigInt(trade.cap))
    throw new Refusal(
      "The premium would reach the payout cap. Raise the cap or move the strike.",
    );
  const t = [...request.t];
  t[4] = premium;
  t[7] = "0"; // prepareQuote fills in a fresh seller key.
  t[8] = random();
  return { t, expiry: trade.expiry, deadline: seconds + FIRM_SECONDS };
}
