import {
  cappedOption,
  deviation,
  fairValue,
  firmCost,
  volatilityUntil,
  type CappedOption,
  type Volatility,
} from "../pricing";
import { parseTrade, type Terms } from "../protocol";
import type { Profile } from "./profile";

// One option in the dealer's book. `sign` is 1 when the dealer holds it and -1
// when the dealer wrote it.
export type Holding = CappedOption & { sign: 1 | -1; expiry: number };
export type Quote = {
  // The price now, or the two ends of where it could be.
  spots: number[];
  volatility: Volatility;
  time: number;
};

export const holding = (terms: Terms, side: number): Holding => ({
  ...cappedOption(parseTrade(terms)),
  sign: side === 0 ? 1 : -1,
  expiry: terms.expiry,
});

// Moves of up to three standard deviations, weighted by how likely each is.
const MOVES = Array.from({ length: 13 }, (_, i) => (i - 6) / 2);
const WEIGHTS = MOVES.map((move) => Math.exp((-move * move) / 2));
const TOTAL_WEIGHT = WEIGHTS.reduce((sum, weight) => sum + weight, 0);

const middle = ({ spots }: Quote) =>
  spots.reduce((sum, spot) => sum + spot, 0) / spots.length;

// What the book is worth after each move, at the time of `horizon`.
function outcomes(book: Holding[], quote: Quote, horizon: number) {
  const { volatility, time } = quote;
  const annual = volatilityUntil(volatility, horizon - time);
  const step = deviation(annual, horizon - time);
  return MOVES.map((move) => {
    const spot = middle(quote) * Math.exp(move * step);
    return book.reduce(
      (sum, option) =>
        sum +
        option.sign * fairValue(option, spot, annual, option.expiry - horizon),
      0,
    );
  });
}

// The standard deviation of the book's value, and its worst loss from here.
export function risk(book: Holding[], quote: Quote, horizon: number) {
  if (!book.length) return { spread: 0, loss: 0 };
  const values = outcomes(book, quote, horizon);
  const mean =
    values.reduce((sum, value, i) => sum + value * WEIGHTS[i], 0) /
    TOTAL_WEIGHT;
  const variance =
    values.reduce(
      (sum, value, i) => sum + (value - mean) ** 2 * WEIGHTS[i],
      0,
    ) / TOTAL_WEIGHT;
  return {
    spread: Math.sqrt(variance),
    loss: Math.max(mean - Math.min(...values), 0),
  };
}

// The dealer's price for one option, or nothing when the book would then risk
// more than the dealer's limit. `sign` is what the trade adds: 1 when the dealer
// buys, -1 when it sells. Buying back a written option therefore offsets it, and
// gets a better price.
export function price(
  { spread, riskAversion, maxLossPerMarket }: Profile,
  book: Holding[],
  option: Holding,
  quote: Quote,
) {
  const { sign, expiry } = option;
  const remaining = expiry - quote.time;
  const annual =
    volatilityUntil(quote.volatility, remaining) * (1 - sign * spread);
  const values = quote.spots.map((spot) =>
    fairValue(option, spot, annual, remaining),
  );
  const before = risk(book, quote, expiry);
  const after = risk([...book, option], quote, expiry);
  if (after.loss > maxLossPerMarket && after.loss > before.loss) return;
  // Risk costs up to twice as much as the book approaches its limit.
  const cost = (position: typeof before) =>
    riskAversion * position.spread * (1 + position.loss / maxLossPerMarket);
  const fee = firmCost(option, middle(quote), annual, remaining);
  // Reducing risk can waive the fee. It never makes the dealer pay extra.
  const charge = Math.max(cost(after) - cost(before), -fee);
  const fair = sign === 1 ? Math.min(...values) : Math.max(...values);
  return fair - sign * (fee + charge);
}
