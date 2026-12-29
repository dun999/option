import { useState, useEffect } from "react";
import history from "../history.json";
import { isMarketData, type Data } from "../market-data";

function initialData(): Data {
  if (!isMarketData(history)) throw Error("Invalid saved market history");
  return history;
}

export function useMarketData() {
  const [data, setData] = useState(initialData);
  // Use the same timestamp on the server and during hydration.
  const [time, setTime] = useState(() => data.series.BTC.at(-1)![0]);
  const [fresh, setFresh] = useState<boolean>();

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/markets", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
        });
        const next: unknown = response.ok ? await response.json() : null;
        if (controller.signal.aborted) return;
        if (!isMarketData(next)) {
          setFresh(false);
          return;
        }
        setData((previous) => ({
          ...next,
          series: { ...previous.series, ...next.series },
        }));
        setFresh(true);
      } catch {
        if (!controller.signal.aborted) setFresh(false);
      }
    }
    const tick = () => setTime(Date.now());
    tick();
    void refresh();
    const clock = setInterval(tick, 1000);
    const prices = setInterval(refresh, 60000);
    return () => {
      controller.abort();
      clearInterval(clock);
      clearInterval(prices);
    };
  }, []);
  return { data, time, fresh };
}
