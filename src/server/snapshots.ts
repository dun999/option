import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import deployment from "../deployment.json";
import {
  EXPIRY_INTERVAL_SECONDS,
  PRICE_LIMIT,
  PRICE_WINDOW_SECONDS,
} from "../protocol";

// One empty marker per public expiry. The keeper must not learn the market,
// wallet, or any of the private terms. Both processes run from the repo root.
export const snapshotDirectory = join("build", "expiries", deployment.id);

export function isExpiry(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value % EXPIRY_INTERVAL_SECONDS === 0
  );
}

export async function scheduleSnapshot(
  expiry: number,
  directory = snapshotDirectory,
) {
  if (!isExpiry(expiry)) throw Error("Invalid snapshot time");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, String(expiry)), "");
}

// Allow time for Reflector to publish. Space out retries on quiet feeds,
// including during a prolonged outage of a single market. Zero is a final
// refund price, while u64::MAX is still pending (contracts/src/oracle.rs).
const PUBLISH_DELAY_SECONDS = 45;
const ERROR_RETRY_SECONDS = 60;

function nextObservation(expiry: number, time: number) {
  const finalCheck = expiry + PRICE_WINDOW_SECONDS + 10;
  if (time >= finalCheck) return time + ERROR_RETRY_SECONDS;
  const backoff = Math.max(600, time - expiry);
  return Math.min(time + backoff, finalCheck);
}

type Keeper = {
  now: () => number;
  prices: (expiry: number) => Promise<bigint[]>;
  sample: (expiry: number) => Promise<void>;
};

export function createKeeper(
  { now, prices, sample }: Keeper,
  directory = snapshotDirectory,
) {
  const retryAt = new Map<number, number>();
  const pending = async (expiry: number) =>
    (await prices(expiry)).some((price) => price >= PRICE_LIMIT);

  return async function poll() {
    await mkdir(directory, { recursive: true });
    // All samples use the same sponsor sequence. Await each one in order.
    for (const file of await readdir(directory)) {
      const expiry = Number(file);
      if (!isExpiry(expiry) || file !== String(expiry)) continue;
      const due = retryAt.get(expiry) ?? expiry + PUBLISH_DELAY_SECONDS;
      if (now() < due) continue;
      try {
        if (await pending(expiry)) {
          await sample(expiry);
          if (await pending(expiry)) {
            retryAt.set(expiry, nextObservation(expiry, now()));
            continue;
          }
        }
        await unlink(join(directory, file));
        retryAt.delete(expiry);
      } catch {
        console.warn("Retrying snapshot", expiry);
        retryAt.set(expiry, now() + ERROR_RETRY_SECONDS);
      }
    }
  };
}
