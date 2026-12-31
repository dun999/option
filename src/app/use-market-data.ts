import { useEffect, useState } from "react";
import { isMarketData, type Data } from "../market-data";

const REFRESH_MS = 60_000;
const RETRY_MS = 10_000;

// Live prices or none. `fresh` is undefined until the first answer. After an
// outage begins, the last real observations stay on screen and trading stops.
export function useMarketData() {
  const [data, setData] = useState<Data>({ series: {} });
  // The server renders no clock, so hydration sees the same page.
  const [time, setTime] = useState(0);
  const [fresh, setFresh] = useState<boolean>();

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const response = await fetch("/api/markets", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(30_000),
          ]),
        });
        const next: unknown = response.ok ? await response.json() : null;
        return isMarketData(next) ? next : undefined;
      } catch {
        return undefined;
      }
    }
    async function refresh() {
      const next = await read();
      if (controller.signal.aborted) return;
      if (next) setData(next);
      setFresh(!!next);
      timer = setTimeout(refresh, next ? REFRESH_MS : RETRY_MS);
    }
    const tick = () => setTime(Date.now());
    tick();
    void refresh();
    const clock = setInterval(tick, 1000);
    return () => {
      controller.abort();
      clearInterval(clock);
      clearTimeout(timer);
    };
  }, []);
  return { data, time, fresh };
}
