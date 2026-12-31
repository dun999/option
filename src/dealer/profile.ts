import { isRecord } from "../validation";

// How one dealer trades. `dealers.json` holds the ones `npm run live` starts.
export type Profile = {
  name: string;
  port: number;
  // Part of the volatility added when selling and subtracted when buying.
  spread: number;
  // What a dollar of added risk costs the customer.
  riskAversion: number;
  // The most to commit to one trade, in dollars, and for how long.
  maxCap: number;
  maxDays: number;
  // The most the book may lose in one market in the worst case below.
  maxLossPerMarket: number;
};

const within = (value: unknown, low: number, high: number) =>
  typeof value === "number" && value >= low && value <= high;

export function isProfile(value: unknown): value is Profile {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    /^[A-Za-z][A-Za-z0-9-]{1,23}$/.test(value.name) &&
    Number.isInteger(value.port) &&
    within(value.port, 1, 65_535) &&
    within(value.spread, 0, 0.9) &&
    within(value.riskAversion, 0, 10) &&
    within(value.maxCap, 1, 1e9) &&
    within(value.maxDays, 0, 32) &&
    within(value.maxLossPerMarket, 1, 1e12)
  );
}
