import type { PricePoint } from "./market-data";
import { FIAT_MARKET_START, fmt, tickers, units } from "./protocol";

const SECONDS_PER_YEAR = 365 * 86_400;
const MAX_VOLATILITY = 3;
// The dealer earns the gap between realized volatility and the volatility it
// charges, plus a small fee on the exposure. Neither applies to intrinsic value.
const VOLATILITY_MARKUP = 1.25;
const EXPOSURE_FEE = 0.001;

export type CappedOption = {
  put: boolean;
  strike: number;
  quantity: number;
  cap: number;
};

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

// Capping the payout is the same as selling a second option further out, at
// the price where the payout first reaches the cap.
export function fairValue(
  { put, strike, quantity, cap }: CappedOption,
  spot: number,
  volatility: number,
  seconds: number,
) {
  const deviation =
    volatility * Math.sqrt(Math.max(seconds, 0) / SECONDS_PER_YEAR);
  const limit = strike + ((put ? -1 : 1) * cap) / quantity;
  const spread =
    vanilla(put, spot, strike, deviation) -
    vanilla(put, spot, limit, deviation);
  return Math.min(Math.max(spread * quantity, 0), cap);
}

// A quiet day should not produce a near-zero price. These floors reflect how
// much each kind of asset can move after a calm period.
function minimumVolatility(market: number) {
  if (["DAI", "USDC", "USDT"].includes(tickers[market])) return 0.02;
  if (tickers[market] === "XAU") return 0.15;
  return market >= FIAT_MARKET_START || tickers[market] === "EURC" ? 0.1 : 0.5;
}

export function annualVolatility(market: number, points: PricePoint[]) {
  let variance = 0;
  let elapsed = 0;
  for (let i = 1; i < points.length; i++) {
    const [time, price] = points[i];
    const [previousTime, previousPrice] = points[i - 1];
    variance += Math.log(price / previousPrice) ** 2;
    elapsed += (time - previousTime) / 1000;
  }
  const realized = elapsed
    ? Math.sqrt((variance / elapsed) * SECONDS_PER_YEAR)
    : 0;
  return Math.min(
    Math.max(realized, minimumVolatility(market)),
    MAX_VOLATILITY,
  );
}

// The browser uses this for its estimate and the dealer uses it for a firm
// quote. They differ only when a new oracle price arrives in between.
export function dealerPremium(
  market: number,
  option: { put: boolean; strike: string; quantity: string; cap: string },
  points: PricePoint[],
  seconds: number,
): string {
  const spot = points.at(-1)?.[1];
  if (!spot) throw Error("Market unavailable");
  const terms = {
    put: option.put,
    strike: fmt(option.strike),
    quantity: fmt(option.quantity),
    cap: fmt(option.cap),
  };
  const volatility = annualVolatility(market, points) * VOLATILITY_MARKUP;
  const fee = EXPOSURE_FEE * spot * terms.quantity;
  const premium = fairValue(terms, spot, volatility, seconds) + fee;
  // Round up to a cent, so the quoted price is exactly what the wallet shows.
  return units((Math.ceil(premium * 100) / 100).toFixed(2));
}
