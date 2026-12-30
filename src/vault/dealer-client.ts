import { parseTrade, type Terms } from "../protocol";
import { isRecord } from "../validation";

export type DealerStatus = { maxCap: number; maxDays: number };

export async function dealerStatus(): Promise<DealerStatus | undefined> {
  const response = await fetch("/api/dealer").catch(() => undefined);
  if (!response?.ok) return;
  const status: unknown = await response.json();
  if (
    isRecord(status) &&
    typeof status.maxCap === "number" &&
    typeof status.maxDays === "number"
  )
    return { maxCap: status.maxCap, maxDays: status.maxDays };
  return undefined;
}

export async function askDealer(code: string): Promise<string> {
  const response = await fetch("/api/dealer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const result: unknown = await response.json().catch(() => undefined);
  if (response.ok && isRecord(result) && typeof result.code === "string")
    return result.code;
  throw Error(
    isRecord(result) && typeof result.error === "string"
      ? result.error
      : "The dealer did not answer. Try again.",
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
