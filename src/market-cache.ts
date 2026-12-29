import type { Data } from "./market-data";

const CACHE_TTL_MS = 45_000;

// Share a single read between clients. The TTL starts after a successful
// response, and a rejected request must never poison subsequent reads.
export function createMarketCache(load: () => Promise<Data>, now = Date.now) {
  let pending: Promise<Data> | undefined;
  let cached: { data: Data; expires: number } | undefined;

  return async function getMarkets(): Promise<Data> {
    if (cached && cached.expires > now()) return cached.data;
    if (pending) return pending;
    try {
      pending = load();
      const data = await pending;
      cached = { data, expires: now() + CACHE_TTL_MS };
      return data;
    } finally {
      pending = undefined;
    }
  };
}
