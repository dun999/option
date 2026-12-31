import assert from "node:assert/strict";
import test from "node:test";
import type { PricePoint } from "../src/market-data";
import {
  cents,
  estimatePrice,
  fairValue,
  measureVolatility,
  volatilityUntil,
} from "../src/pricing";
import { fmt, units } from "../src/protocol";

const YEAR = 365 * 86_400;
const DAY_MS = 86_400_000;
const close = (actual: number, expected: number, tolerance = 0.005) =>
  assert(
    Math.abs(actual - expected) < tolerance,
    `${actual} is not close to ${expected}`,
  );
// Far enough away that the cap does not affect the price.
const uncapped = 1e6;

test("uncapped prices match the standard Black-Scholes reference values", () => {
  const option = { strike: 100, quantity: 1, cap: uncapped };
  // S = K = 100, 20% volatility, one year, no interest.
  close(fairValue({ ...option, put: false }, 100, 0.2, YEAR), 7.9656);
  close(fairValue({ ...option, put: true }, 100, 0.2, YEAR), 7.9656);
  // Put-call parity: C - P = S - K.
  const call = fairValue({ ...option, put: false }, 110, 0.35, YEAR / 4);
  const put = fairValue({ ...option, put: true }, 110, 0.35, YEAR / 4);
  close(call - put, 10);
});

test("a capped option is worth less than an uncapped one and never exceeds the cap", () => {
  for (const put of [false, true]) {
    const option = { put, strike: 100, quantity: 2 };
    let previous = 0;
    for (const cap of [1, 5, 20, 80, 199]) {
      const value = fairValue({ ...option, cap }, 100, 0.8, YEAR / 12);
      assert(value > previous && value < cap);
      previous = value;
    }
    const full = fairValue({ ...option, cap: uncapped }, 100, 0.8, YEAR / 12);
    assert(previous <= full);
  }
});

test("at expiry the value equals the capped payoff", () => {
  const call = { put: false, strike: 100, quantity: 2, cap: 30 };
  assert.equal(fairValue(call, 90, 0.5, 0), 0);
  assert.equal(fairValue(call, 110, 0.5, 0), 20);
  assert.equal(fairValue(call, 200, 0.5, 0), 30);
  const put = { ...call, put: true };
  assert.equal(fairValue(put, 90, 0.5, 0), 20);
  assert.equal(fairValue(put, 10, 0.5, 0), 30);
});

// Prices that move by `step` at every point.
const walk = (step: number, spacing: number, count = 720): PricePoint[] =>
  Array.from({ length: count }, (_, i) => [
    1_800_000_000_000 + i * spacing,
    100 * (i % 2 ? Math.exp(step) : 1),
  ]);

test("volatility is annualized from the time each move took", () => {
  const hour = 3_600_000;
  // 1% every hour: 0.01 * sqrt(24 * 365).
  close(measureVolatility(0, walk(0.01, hour), DAY_MS).typical, 0.936, 0.001);
  close(measureVolatility(0, walk(0.01, hour), DAY_MS).recent, 0.936, 0.001);
  // 1% a day is much calmer, although both have as many points.
  close(measureVolatility(16, walk(0.01, DAY_MS), DAY_MS).typical, 0.191, 0.01);
  // A weekend gap counts as three days, not one.
  const gaps = walk(0.01, DAY_MS).map(([time, price]): PricePoint => [
    time * 3 - 2 * 1_800_000_000_000,
    price,
  ]);
  close(measureVolatility(16, gaps, DAY_MS).typical, 0.11, 0.01);

  // The recent figure follows the last day after a calm month turns wild.
  const calm = walk(0.004, hour);
  const wild = calm.map(([time, price], i): PricePoint =>
    i < 700 ? [time, price] : [time, i % 2 ? price * 1.03 : price],
  );
  const turned = measureVolatility(0, wild, DAY_MS);
  assert(turned.recent > 1.8 * turned.typical);

  const floor = { recent: 0.25, typical: 0.25 };
  assert.deepEqual(measureVolatility(0, walk(0, hour), DAY_MS), floor);
  assert.equal(measureVolatility(0, walk(0.5, hour), DAY_MS).typical, 3);
  assert.equal(measureVolatility(12, walk(0, hour), DAY_MS).typical, 0.02);
  assert.deepEqual(measureVolatility(0, [], DAY_MS), floor);
});

test("short options follow recent volatility and long ones the month", () => {
  const volatility = { recent: 1, typical: 0.5 };
  close(volatilityUntil(volatility, 60), 1, 0.001);
  assert(volatilityUntil(volatility, 86_400) < 0.95);
  const month = volatilityUntil(volatility, 30 * 86_400);
  assert(month > 0.5 && month < 0.56);
  const flat = { recent: 0.4, typical: 0.4 };
  close(volatilityUntil(flat, 7 * 86_400), 0.4, 1e-9);
});

test("estimates charge for time and firm quotes, and round against the trader in whole cents", () => {
  const option = { put: false, strike: 100, quantity: 10, cap: 500 };
  const volatility = { recent: 0.5, typical: 0.5 };
  const estimate = (seconds: number, selling = false, patch = {}) =>
    fmt(
      estimatePrice({ ...option, ...patch }, 100, volatility, seconds, selling),
    );
  assert(estimate(86_400) > estimate(3600));
  assert(estimate(3600) > estimate(3600, true));
  // Being $10 in the money adds $100 without a percentage markup on it. What
  // remains is the chance of a move in the two minutes that a quote is firm.
  close(estimate(600, false, { strike: 90 }), 100.44, 0.01);
  close(estimate(600, true, { strike: 90 }), 99.65, 0.01);

  assert.equal(cents(1.001, true), units(1.01));
  assert.equal(cents(1.009, false), units(1));
  assert.equal(cents(1.1, true), units(1.1));
  assert.equal(cents(1.1, false), units(1.1));
  assert.equal(cents(-3, false), "0");
});
