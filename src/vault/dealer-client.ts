import { parseTrade, type Terms } from "../protocol";
import { isRecord } from "../validation";

export type DealerStatus = {
  name: string;
  // The most a dealer pays out on one trade, in dollars, and for how long.
  maxCap: number;
  maxDays: number;
  // Its money is in the vault.
  ready: boolean;
};
// One dealer's answer to a request: a sealed reply, or why there is none.
export type Answer = { dealer: string; code?: string; error: string };

const isStatus = (value: unknown): value is DealerStatus =>
  isRecord(value) &&
  typeof value.name === "string" &&
  typeof value.maxCap === "number" &&
  typeof value.maxDays === "number" &&
  typeof value.ready === "boolean";

export async function dealerStatuses(): Promise<DealerStatus[]> {
  const response = await fetch("/api/dealers").catch(() => undefined);
  const list: unknown = response?.ok && (await response.json());
  return Array.isArray(list) ? list.filter(isStatus) : [];
}

export async function askDealers(code: string): Promise<Answer[]> {
  const response = await fetch("/api/dealers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const result: unknown = await response.json().catch(() => undefined);
  if (response.ok && Array.isArray(result))
    return result.filter(isRecord).map(({ dealer, code, error }) => ({
      dealer: String(dealer),
      ...(typeof code === "string" && { code }),
      error:
        typeof error === "string" ? error : "This dealer sent no valid reply.",
    }));
  throw Error(
    isRecord(result) && typeof result.error === "string"
      ? result.error
      : "The dealers did not answer. Try again.",
  );
}

// A dealer may only fill in its premium, key, salt and deadline. A person can
// negotiate the rest, but an automatic reply should never change the trade.
export function isSameTrade(requested: Terms, offered: Terms) {
  const [a, b] = [parseTrade(requested), parseTrade(offered)];
  return (
    ["market", "put", "strike", "quantity", "cap", "expiry"] as const
  ).every((field) => a[field] === b[field]);
}
