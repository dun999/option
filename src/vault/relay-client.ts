import type { Proof } from "../protocol";
import { isRecord } from "../validation";

export type RelayCommand =
  | ["open", Proof, Proof]
  | ["close", Proof, Proof]
  | ["transfer", Proof, Proof]
  | ["settle", Proof]
  | ["spend", string, Proof]
  | ["sample", number];

export type Relay = (...command: RelayCommand) => Promise<string>;

export const RELAY_UNCONFIRMED =
  "The network could not confirm this operation. Sync the vault and check the quote's deadline before you retry.";

export function createRelayClient(url: string): Relay {
  return async (...[method, ...args]) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, args }),
    });
    if (response.status === 429)
      throw Error("The fee sponsor is busy. Retry in one minute.");
    const result: unknown = await response.json();
    if (response.ok && isRecord(result) && typeof result.hash === "string")
      return result.hash;
    if (isRecord(result) && typeof result.error === "string")
      throw Error(result.error);
    throw Error(RELAY_UNCONFIRMED);
  };
}
