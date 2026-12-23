import { Contract, scValToNative } from "@stellar/stellar-sdk";
import { server, read } from "./chain";
import { tickers } from "./protocol";
export const feeds = [
  "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
];
export type Data = {
  series: Record<string, [number, number][]>;
  amm?: { price: number; liquidity: number; time: number };
};
async function retry<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch {
    await new Promise((r) => setTimeout(r, 300));
    return read();
  }
}
export async function markets(): Promise<Data> {
  const seq = (await retry(() => server.getLatestLedger())).sequence;
  const series: Data["series"] = {};
  const pools = fetch(
    "https://horizon.stellar.org/liquidity_pools/a468d41d8e9b8f3c7209651608b74b7db7ac9952dcae0cdf24871d1d9c7b0088",
    { signal: AbortSignal.timeout(5500) },
  )
    .then((r) => r.json())
    .then((r) => {
      const [x, y] = r.reserves;
      if (
        x.asset === "native" &&
        y.asset ===
          "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
      )
        return {
          price: +y.amount / +x.amount,
          liquidity: +y.amount * 2,
          time: Date.parse(r.last_modified_time),
        };
    })
    .catch(() => undefined);
  await Promise.allSettled(
    feeds.map(async (id, index) => {
      const c = new Contract(id);
      const [base, dec, res] = await Promise.all(
        ["base", "decimals", "resolution"].map((m) =>
          retry(() => read(c.call(m))),
        ),
      );
      if (base[1] !== "USD" || dec !== 14 || res !== 300)
        throw Error("Unexpected oracle configuration");
      const pages = await Promise.all(
        [0, 1, 2].map((i) =>
          retry(() =>
            server.getEvents({
              startLedger: seq - 6500 * (i + 1),
              endLedger: seq - 6500 * i,
              filters: [{ type: "contract", contractIds: [id] }],
              limit: 250,
            }),
          ).catch(() => ({ events: [] })),
        ),
      );
      for (const page of pages)
        for (const e of page.events) {
          if (scValToNative(e.topic[1]) !== "update") continue;
          const time = Number(scValToNative(e.topic[2]));
          for (const [name, price] of scValToNative(e.value).update_data) {
            if (
              !tickers.includes(name) ||
              +(tickers.indexOf(name) >= 16) !== index ||
              price <= 0n
            )
              continue;
            (series[name] ??= []).push([
              time,
              Number(price / 100000000n) / 1e6,
            ]);
          }
        }
    }),
  );
  if (!series.BTC?.length) throw Error("Missing BTC feed");
  for (const a of Object.values(series)) a.sort((a, b) => a[0] - b[0]);
  return { series, amm: await pools };
}
