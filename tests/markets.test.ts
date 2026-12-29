import assert from "node:assert/strict";
import test from "node:test";
import { nativeToScVal, type rpc } from "@stellar/stellar-sdk";
import { server } from "../src/chain";
import { createMarketCache } from "../src/market-cache";
import { type Data, isMarketData } from "../src/market-data";
import { feeds, markets, priceSeries } from "../src/markets";

const time = 1_797_941_400_000;
const usd = 10n ** 14n;
const data: Data = { series: { BTC: [[time, 45000]] } };

function update(at: number, prices: unknown[]) {
  return {
    topic: [
      nativeToScVal("prices"),
      nativeToScVal("update", { type: "symbol" }),
      nativeToScVal(BigInt(at)),
    ],
    value: nativeToScVal({ update_data: prices }),
  };
}

test("Reflector history uses the contract feed, precision and one point per timestamp", () => {
  const prices = [
    ["BTC", 45000n * usd + 12345678900000n],
    ["EUR", usd],
    ["ETH", 1n],
    ["XLM", -1n],
    ["unknown", usd],
  ];
  const events = [
    update(time, [["BTC", 44999n * usd]]),
    { topic: [], value: nativeToScVal(null) },
    update(time - 300000, [["BTC", 44900n * usd]]),
    update(time, [null, ["ETH", "invalid"], ...prices]),
  ];
  assert.deepEqual(priceSeries(feeds[0], events), {
    BTC: [
      [time - 300000, 44900],
      [time, 45000.123456],
    ],
  });
  assert.deepEqual(priceSeries(feeds[1], events), { EUR: [[time, 1]] });
});

test("market payloads require BTC and valid ordered prices and pool data", () => {
  assert(isMarketData(data));
  assert(!isMarketData({ series: { ETH: [[time, 1]] } }));
  assert(!isMarketData({ series: { BTC: [] } }));
  assert(
    !isMarketData({
      series: {
        BTC: [
          [time, 1],
          [time, 2],
        ],
      },
    }),
  );
  assert(!isMarketData({ series: { BTC: [[time, 1]], XLM: [[time, 0]] } }));
  assert(
    !isMarketData({ ...data, amm: { price: Infinity, liquidity: 3, time } }),
  );
});

test("optional feeds fail independently while BTC is required", async (t) => {
  const configuration = [
    nativeToScVal(["Other", "USD"]),
    nativeToScVal(14, { type: "u32" }),
    nativeToScVal(300, { type: "u32" }),
  ];
  let calls = 0;
  let btcAvailable = true;
  t.mock.method(server, "getLatestLedger", async () => ({ sequence: 20000 }));
  t.mock.method(server, "simulateTransaction", async () => ({
    transactionData: {},
    result: { retval: configuration[calls++ % 3] },
  }));
  t.mock.method(
    server,
    "getEvents",
    async (request: rpc.Api.GetEventsRequest) => ({
      events:
        btcAvailable && request.filters[0].contractIds?.[0] === feeds[0]
          ? [update(time, [["BTC", 45000n * usd]])]
          : [],
    }),
  );
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );

  assert.deepEqual((await markets()).series, data.series);
  btcAvailable = false;
  await assert.rejects(markets(), /Missing BTC feed/);
});

test("cache coalesces slow reads, expires after completion and retries after failure", async () => {
  let now = 0;
  let calls = 0;
  const get = createMarketCache(
    async () => {
      calls++;
      if (calls === 2) throw Error("Offline");
      return data;
    },
    () => now,
  );
  const pending = get();
  now += 60_000;
  await Promise.all([pending, get()]);
  now += 44_999;
  assert.equal(await get(), data);
  assert.equal(calls, 1);
  now++;
  await assert.rejects(get(), /Offline/);
  assert.equal(await get(), data);
  assert.equal(calls, 3);
});
