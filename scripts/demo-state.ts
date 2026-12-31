import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { contractId } from "../src/network";
import { tickers } from "../src/protocol";
import { writePrivateJson } from "../src/server/private-file";
import { isRecord } from "../src/validation";
import { isVault, type State } from "../src/vault/model";

// Reflector lists MATIC on Testnet but never prices it, so the refund trade
// meets a real outage and both traders get their money back. DAI would not do:
// its feed only has gaps.
const products = {
  call: { market: "BTC", put: false },
  put: { market: "BTC", put: true },
  // Both traders agree on a price and end the trade early.
  close: { market: "BTC", put: false },
  // The buyer sells the position to a third trader, who holds it to expiry.
  sale: { market: "BTC", put: false },
  refund: { market: "MATIC", put: false },
};
export type Product = keyof typeof products;
export const productNames = Object.keys(products);
export const isProduct = (value: string): value is Product =>
  Object.hasOwn(products, value);
export function product(kind: Product) {
  const { market, put } = products[kind];
  return { put, ticker: market, market: tickers.indexOf(market) };
}

// The same encrypted-vault contents as in the browser, one per trader. They are
// saved before every transaction, so an interrupted demo can always resume.
export type Name = "buyer" | "seller" | "newcomer";
const names: Name[] = ["buyer", "seller", "newcomer"];
export type Demo = {
  vaults: Record<Name, State>;
  // The latest transaction of each kind, for `npm run inspect`.
  hashes: Record<string, string>;
};

// A saved demo belongs to one deployment and cannot resume on another.
export const demoPath = (kind: Product) =>
  `build/demo-${kind}-${contractId}.json`;

function isDemo(value: unknown): value is Demo {
  if (!isRecord(value)) return false;
  const { vaults, hashes } = value;
  return (
    isRecord(vaults) &&
    names.every((name) => isVault(vaults[name])) &&
    isRecord(hashes) &&
    Object.values(hashes).every(
      (hash) => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash),
    )
  );
}

export function loadDemo(path: string): Demo | undefined {
  if (!existsSync(path)) return;
  try {
    const demo: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (isDemo(demo)) return demo;
  } catch {
    // Do not include any of the file's private data in diagnostics.
  }
  throw Error(
    `Cannot resume ${path}. Keep the file and restore a compatible copy.`,
  );
}

export function saveDemo(path: string, demo: Demo) {
  mkdirSync("build", { recursive: true });
  writePrivateJson(path, demo);
}
