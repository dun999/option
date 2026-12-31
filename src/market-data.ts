import type { Volatility } from "./pricing";
import { isRecord } from "./validation";

export type PricePoint = [timeMs: number, priceUsd: number];
export type PoolQuote = { price: number; liquidity: number; time: number };

export type Data = {
  series: Record<string, PricePoint[]>;
  // Annual volatility by market. A market without it gets no quotes.
  volatility?: Record<string, Volatility>;
  amm?: PoolQuote;
};

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function isPoolQuote(value: unknown): value is PoolQuote {
  return (
    isRecord(value) &&
    positive(value.price) &&
    positive(value.liquidity) &&
    positive(value.time) &&
    Number.isSafeInteger(value.time)
  );
}

const isVolatility = (value: unknown): value is Volatility =>
  isRecord(value) && positive(value.recent) && positive(value.typical);

// The chart and quote checks use the last observations, in chronological order.
function isPriceSeries(value: unknown): value is PricePoint[] {
  if (!Array.isArray(value) || !value.length) return false;
  let previous = 0;
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2) return false;
    const [time, price] = point;
    if (!Number.isSafeInteger(time) || time <= previous || !positive(price))
      return false;
    previous = time;
  }
  return true;
}

export function isMarketData(value: unknown): value is Data {
  return (
    isRecord(value) &&
    isRecord(value.series) &&
    Object.hasOwn(value.series, "BTC") &&
    Object.values(value.series).every(isPriceSeries) &&
    (value.amm === undefined || isPoolQuote(value.amm)) &&
    (value.volatility === undefined ||
      (isRecord(value.volatility) &&
        Object.values(value.volatility).every(isVolatility)))
  );
}
