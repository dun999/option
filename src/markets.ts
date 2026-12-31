import { Contract, scValToNative, type rpc } from "@stellar/stellar-sdk";
import { isRecord } from "./validation";
import { read, server } from "./chain";
import { network } from "./network";
import { measureVolatility, type Volatility } from "./pricing";
import { volatilities } from "./volatility";
import { type Data, isPoolQuote } from "./market-data";
import {
  EXPIRY_INTERVAL_SECONDS,
  FIAT_MARKET_START,
  PRICE_LIMIT,
  fmt,
  tickers,
} from "./protocol";

export type { Data } from "./market-data";

export const feeds = [network.oracles.crypto, network.oracles.fiat];
type Feed = string;
type FeedEvent = Pick<rpc.Api.EventResponse, "topic" | "value">;

const feedSymbols: Record<Feed, Set<string>> = {
  [feeds[0]]: new Set(tickers.slice(0, FIAT_MARKET_START)),
  [feeds[1]]: new Set(tickers.slice(FIAT_MARKET_START)),
};
const LEDGERS_PER_PAGE = 6500;
const POOL_URL =
  "https://horizon.stellar.org/liquidity_pools/a468d41d8e9b8f3c7209651608b74b7db7ac9952dcae0cdf24871d1d9c7b0088";
const USDC = "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

async function retryRead<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return request();
  }
}

function decodeUpdate({ topic, value }: FeedEvent) {
  if (topic.length < 3) return;
  try {
    if (scValToNative(topic[1]) !== "update") return;
    const timestamp: unknown = scValToNative(topic[2]);
    if (typeof timestamp !== "bigint" && typeof timestamp !== "number") return;
    const time = Number(timestamp);
    const payload: unknown = scValToNative(value);
    if (
      Number.isSafeInteger(time) &&
      time > 0 &&
      isRecord(payload) &&
      Array.isArray(payload.update_data)
    ) {
      return { time, entries: payload.update_data };
    }
    return undefined;
  } catch {
    // One undecodable event should not drop the rest of the ledger range.
    return;
  }
}

export function priceSeries(feed: Feed, events: FeedEvent[]): Data["series"] {
  const points = new Map<string, Map<number, number>>();
  for (const event of events) {
    const update = decodeUpdate(event);
    if (!update) continue;
    for (const entry of update.entries) {
      if (!Array.isArray(entry)) continue;
      const [symbol, price] = entry;
      if (!feedSymbols[feed].has(symbol) || typeof price !== "bigint") continue;

      // Match contracts/src/oracle.rs: 14 decimals truncated to 6 before display.
      const scaled = price / 100_000_000n;
      if (scaled <= 0n || scaled >= PRICE_LIMIT) continue;
      const observations = points.get(symbol) ?? new Map<number, number>();
      observations.set(update.time, fmt(scaled));
      points.set(symbol, observations);
    }
  }

  const series: Data["series"] = {};
  for (const [symbol, observations] of points) {
    series[symbol] = [...observations].sort(([a], [b]) => a - b);
  }
  return series;
}

async function feedHistory(feed: Feed, latest: number) {
  const contract = new Contract(feed);
  const [base, decimals, resolution] = await Promise.all(
    ["base", "decimals", "resolution"].map((method) =>
      retryRead(() => read(contract.call(method))),
    ),
  );
  if (
    !Array.isArray(base) ||
    base[1] !== "USD" ||
    decimals !== 14 ||
    resolution !== EXPIRY_INTERVAL_SECONDS
  ) {
    throw Error("Unexpected oracle configuration");
  }

  // Three windows cover about 27 hours. Merge oldest first so a repeated
  // observation is replaced by the newer update, regardless of request order.
  const pages = await Promise.all(
    [2, 1, 0].map(async (offset) => {
      const endLedger = latest - LEDGERS_PER_PAGE * offset;
      if (endLedger <= 1) return [];
      const page = await retryRead(() =>
        server.getEvents({
          startLedger: Math.max(1, endLedger - LEDGERS_PER_PAGE),
          endLedger,
          filters: [{ type: "contract", contractIds: [feed] }],
          limit: 250,
        }),
      ).catch(() => undefined);
      return page?.events ?? [];
    }),
  );
  return priceSeries(feed, pages.flat());
}

// This optional mainnet comparison never supplies a trade or settlement price.
async function poolComparison(): Promise<Data["amm"]> {
  const response = await fetch(POOL_URL, { signal: AbortSignal.timeout(5500) });
  if (!response.ok) return;
  const pool: unknown = await response.json();
  if (
    !isRecord(pool) ||
    !Array.isArray(pool.reserves) ||
    typeof pool.last_modified_time !== "string"
  )
    return;
  const [xlm, usdc] = pool.reserves;
  if (
    !isRecord(xlm) ||
    xlm.asset !== "native" ||
    !isRecord(usdc) ||
    usdc.asset !== USDC ||
    typeof xlm.amount !== "string" ||
    typeof usdc.amount !== "string"
  )
    return;
  const quote = {
    price: Number(usdc.amount) / Number(xlm.amount),
    liquidity: Number(usdc.amount) * 2,
    time: Date.parse(pool.last_modified_time),
  };
  return isPoolQuote(quote) ? quote : undefined;
}

// Outside sources cover most markets. Measure the rest from the oracle's own
// last day.
const STABLE = ["DAI", "USDC", "USDT", "ARS"];
function completeVolatility(
  series: Data["series"],
  known: Record<string, Volatility>,
) {
  const result = { ...known };
  for (const [ticker, points] of Object.entries(series))
    if (!result[ticker] && (STABLE.includes(ticker) || points.length >= 100))
      result[ticker] = measureVolatility(
        tickers.indexOf(ticker),
        points,
        Infinity,
      );
  return result;
}

const VOLATILITY_TTL_MS = 600_000;
let volatility: { value: Record<string, Volatility>; until: number } = {
  value: {},
  until: 0,
};
async function readVolatility() {
  if (Date.now() < volatility.until) return volatility.value;
  const value = await volatilities();
  // Keep earlier values of a source that is down for the moment.
  volatility = {
    value: { ...volatility.value, ...value },
    until:
      Date.now() + (Object.keys(value).length ? VOLATILITY_TTL_MS : 30_000),
  };
  return volatility.value;
}

export async function markets(): Promise<Data> {
  const { sequence } = await retryRead(() => server.getLatestLedger());
  const [crypto, fiat, amm, known] = await Promise.all([
    feedHistory(feeds[0], sequence),
    feedHistory(feeds[1], sequence).catch(() => ({})),
    poolComparison().catch(() => undefined),
    readVolatility(),
  ]);
  if (!crypto.BTC?.length) throw Error("Missing BTC feed");
  const series = { ...crypto, ...fiat };
  return { series, amm, volatility: completeVolatility(series, known) };
}
