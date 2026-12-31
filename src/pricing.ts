import type { PricePoint } from "./market-data";
import { FIAT_MARKET_START, fmt, tickers, units } from "./protocol";

const SECONDS_PER_YEAR = 365 * 86_400;
const MAX_VOLATILITY = 3;
// How long an unusually calm or wild market takes to return to normal.
const REVERSION_SECONDS = 2 * 86_400;

export type CappedOption = {
  put: boolean;
  strike: number;
  quantity: number;
  cap: number;
};
// Annual volatility lately and over the whole sample.
export type Volatility = { recent: number; typical: number };

// Abramowitz and Stegun 26.2.17. The absolute error is below 7.5e-8.
function normalCdf(x: number): number {
  if (x < 0) return 1 - normalCdf(-x);
  const t = 1 / (1 + 0.2316419 * x);
  const tail =
    t *
    (0.31938153 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 1 - (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * tail;
}

// Black-Scholes with a zero interest rate. `deviation` is the standard
// deviation of the log price over the remaining life of the option.
function vanilla(
  put: boolean,
  spot: number,
  strike: number,
  deviation: number,
) {
  const direction = put ? -1 : 1;
  if (strike <= 0) return put ? 0 : spot;
  if (deviation <= 0) return Math.max(direction * (spot - strike), 0);
  const d1 = Math.log(spot / strike) / deviation + deviation / 2;
  const d2 = d1 - deviation;
  return (
    direction *
    (spot * normalCdf(direction * d1) - strike * normalCdf(direction * d2))
  );
}

export const deviation = (volatility: number, seconds: number) =>
  volatility * Math.sqrt(Math.max(seconds, 0) / SECONDS_PER_YEAR);

// Capping the payout is the same as selling a second option further out, at
// the price where the payout first reaches the cap.
export function fairValue(
  { put, strike, quantity, cap }: CappedOption,
  spot: number,
  volatility: number,
  seconds: number,
) {
  const spread = deviation(volatility, seconds);
  const limit = strike + ((put ? -1 : 1) * cap) / quantity;
  const difference =
    vanilla(put, spot, strike, spread) - vanilla(put, spot, limit, spread);
  return Math.min(Math.max(difference * quantity, 0), cap);
}

// A quiet period should not produce a near-zero price. These floors reflect how
// much each kind of asset can move after one.
function minimumVolatility(market: number) {
  const ticker = tickers[market];
  if (["DAI", "USDC", "USDT"].includes(ticker)) return 0.02;
  if (ticker === "XAU") return 0.1;
  if (ticker === "ARS") return 0.15;
  return market >= FIAT_MARKET_START || ticker === "EURC" ? 0.05 : 0.25;
}

// Average squared returns, weighted towards the latest ones. Dividing by the
// time they cover makes hourly candles and daily fixings comparable.
function realized(points: PricePoint[], halfLifeMs: number) {
  const end = points.at(-1)?.[0] ?? 0;
  let variance = 0;
  let elapsed = 0;
  for (let i = 1; i < points.length; i++) {
    const [time, price] = points[i];
    const [previousTime, previousPrice] = points[i - 1];
    const weight = 0.5 ** ((end - time) / halfLifeMs);
    variance += weight * Math.log(price / previousPrice) ** 2;
    elapsed += (weight * (time - previousTime)) / 1000;
  }
  return elapsed ? Math.sqrt((variance / elapsed) * SECONDS_PER_YEAR) : 0;
}

export function measureVolatility(
  market: number,
  points: PricePoint[],
  halfLifeMs: number,
): Volatility {
  const bounded = (value: number) =>
    Math.min(Math.max(value, minimumVolatility(market)), MAX_VOLATILITY);
  return {
    recent: bounded(realized(points, halfLifeMs)),
    typical: bounded(realized(points, Infinity)),
  };
}

// The average until expiry. A short option follows the last day, and a long one
// mostly the last month.
export function volatilityUntil(
  { recent, typical }: Volatility,
  seconds: number,
) {
  const time = Math.max(seconds, 1) / REVERSION_SECONDS;
  const weight = (1 - Math.exp(-time)) / time;
  return Math.sqrt(typical ** 2 + (recent ** 2 - typical ** 2) * weight);
}

export const cappedOption = (option: {
  put: boolean;
  strike: string;
  quantity: string;
  cap: string;
}): CappedOption => ({
  put: option.put,
  strike: fmt(option.strike),
  quantity: fmt(option.quantity),
  cap: fmt(option.cap),
});

// Quotes are in whole cents, rounded in favour of whoever makes them.
export const cents = (value: number, up: boolean) => {
  const count = value * 100;
  // Do not let binary rounding push an exact cent to the next one.
  const whole = up ? Math.ceil(count - 1e-9) : Math.floor(count + 1e-9);
  return units((Math.max(whole, 0) / 100).toFixed(2));
};

// A firm quote is a free option for whoever asked, because the market can move
// while they decide. This is what that is worth on average: a normal variable
// gains 0.4 standard deviations when its losses do not count.
export const FIRM_SECONDS = 120;
const AVERAGE_GAIN = 1 / Math.sqrt(2 * Math.PI);
export function firmCost(
  option: CappedOption,
  spot: number,
  volatility: number,
  seconds: number,
) {
  const move = Math.exp(deviation(volatility, FIRM_SECONDS));
  const [up, down] = [spot * move, spot / move].map((price) =>
    fairValue(option, price, volatility, seconds),
  );
  return (AVERAGE_GAIN * Math.abs(up - down)) / 2;
}

// What dealers usually add when they sell and subtract when they buy: part of
// the volatility, and the cost of a firm quote.
const TYPICAL_SPREAD = 0.12;

// The browser's own estimate. It uses the market data the dealers use, so
// nobody learns about a trade before the trader asks for a quote.
export function estimatePrice(
  option: CappedOption,
  spot: number,
  volatility: Volatility,
  seconds: number,
  selling: boolean,
): string {
  const direction = selling ? -1 : 1;
  const charged =
    volatilityUntil(volatility, seconds) * (1 + direction * TYPICAL_SPREAD);
  const cost = direction * firmCost(option, spot, charged, seconds);
  return cents(fairValue(option, spot, charged, seconds) + cost, !selling);
}
