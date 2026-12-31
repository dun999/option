import type { PricePoint } from "./market-data";
import { measureVolatility, type Volatility } from "./pricing";
import { tickers } from "./protocol";
import { isRecord } from "./validation";

// Real price history from outside the venue. It only informs quotes. Trades
// settle at the prices the contract records.
const TIMEOUT_MS = 10_000;
const DAY_MS = 86_400_000;
const HYPERLIQUID = "https://api.hyperliquid.xyz/info";
const FRANKFURTER = "https://api.frankfurter.dev/v1/";

// Hyperliquid lists Polygon under its new name and gold as a token.
const perpetuals: Record<string, string> = {
  ...Object.fromEntries(
    "BTC ETH XLM SOL XRP ADA AVAX DOT LINK ATOM UNI"
      .split(" ")
      .map((ticker) => [ticker, ticker]),
  ),
  MATIC: "POL",
  XAU: "PAXG",
};
const currencies = "EUR GBP CHF CAD MXN BRL THB".split(" ");

async function json(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw Error(`${new URL(url).host} ${response.status}`);
  return response.json();
}

const hyperliquid = (body: unknown) =>
  json(HYPERLIQUID, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function hourly(coin: string, now: number): Promise<PricePoint[]> {
  const candles = await hyperliquid({
    type: "candleSnapshot",
    req: { coin, interval: "1h", startTime: now - 30 * DAY_MS, endTime: now },
  });
  if (!Array.isArray(candles)) return [];
  return candles.flatMap((candle: unknown): PricePoint[] => {
    if (!isRecord(candle)) return [];
    const [time, close] = [Number(candle.T), Number(candle.c)];
    return time > 0 && close > 0 ? [[time, close]] : [];
  });
}

async function daily(now: number) {
  const start = new Date(now - 90 * DAY_MS).toISOString().slice(0, 10);
  const symbols = currencies.join();
  const body = await json(
    `${FRANKFURTER}${start}..?symbols=${symbols}&base=USD`,
  );
  const days = isRecord(body) && isRecord(body.rates) ? body.rates : {};
  const series = Object.fromEntries(
    currencies.map((ticker): [string, PricePoint[]] => [ticker, []]),
  );
  for (const [day, rates] of Object.entries(days).sort()) {
    if (!isRecord(rates)) continue;
    for (const ticker of currencies) {
      const rate = Number(rates[ticker]);
      if (rate > 0) series[ticker].push([Date.parse(day), 1 / rate]);
    }
  }
  return series;
}

const MIN_POINTS = 20;

// Markets without a source are left out. The caller decides what to do.
export async function volatilities(now = Date.now()) {
  const result: Record<string, Volatility> = {};
  const add = (ticker: string, points: PricePoint[], halfLifeMs: number) => {
    if (points.length >= MIN_POINTS)
      result[ticker] = measureVolatility(
        tickers.indexOf(ticker),
        points,
        halfLifeMs,
      );
  };
  await Promise.all([
    ...Object.entries(perpetuals).map(async ([ticker, coin]) =>
      add(ticker, await hourly(coin, now).catch(() => []), DAY_MS),
    ),
    daily(now).then(
      (series) => {
        for (const ticker of currencies)
          add(ticker, series[ticker], 10 * DAY_MS);
        add("EURC", series.EUR, 10 * DAY_MS);
      },
      () => {},
    ),
  ]);
  return result;
}

// Current prices of the crypto markets and gold, newer than any oracle round.
export async function livePrices() {
  const mids = await hyperliquid({ type: "allMids" });
  if (!isRecord(mids)) return {};
  return Object.fromEntries(
    Object.entries(perpetuals).flatMap(([ticker, coin]) => {
      const price = Number(mids[coin]);
      return price > 0 ? [[ticker, price] as const] : [];
    }),
  );
}
