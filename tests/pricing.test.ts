import assert from "node:assert/strict";
import test from "node:test";
import type { PricePoint } from "../src/market-data";
import { annualVolatility, dealerPremium, fairValue } from "../src/pricing";
import { fmt, units } from "../src/protocol";

const YEAR = 365 * 86_400;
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

function walk(step: number, start = 100): PricePoint[] {
  return Array.from({ length: 289 }, (_, i) => [
    1_800_000_000_000 + i * 300_000,
    start * (i % 2 ? 1 + step : 1),
  ]);
}

test("volatility follows the observed moves between a floor and a ceiling", () => {
  // 0.5% every five minutes is about 162% a year.
  close(annualVolatility(0, walk(0.005)), 1.617, 0.01);
  assert.equal(annualVolatility(0, walk(0)), 0.5);
  assert.equal(annualVolatility(12, walk(0)), 0.02);
  assert.equal(annualVolatility(16, walk(0)), 0.1);
  assert.equal(annualVolatility(24, walk(0)), 0.15);
  assert.equal(annualVolatility(0, walk(0.5)), 3);
  assert.equal(annualVolatility(0, []), 0.5);
});

test("the dealer charges for time, exposure and intrinsic value in whole cents", () => {
  const option = {
    put: false,
    strike: units(100),
    quantity: units(10),
    cap: units(500),
  };
  const quote = (patch: Partial<typeof option>, seconds: number) =>
    fmt(dealerPremium(0, { ...option, ...patch }, walk(0), seconds));
  const short = quote({}, 600);
  assert(short > 1 && short < 3, String(short));
  assert(quote({}, 86_400) > short);
  // Being $10 in the money adds $100 without a percentage markup on it.
  close(quote({ strike: units(90) }, 600), 101, 0.02);
  assert.equal(BigInt(dealerPremium(0, option, walk(0), 600)) % 10_000n, 0n);
  assert.throws(() => dealerPremium(0, option, [], 600), /unavailable/);
});
