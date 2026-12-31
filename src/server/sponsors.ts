import { Keypair, type xdr } from "@stellar/stellar-sdk";
import { send } from "../chain";

// SPONSOR_SECRET, SPONSOR_2_SECRET and so on. They pay network fees and hold
// nothing else.
const sponsorKeys = () =>
  Object.entries(process.env)
    .filter(([name]) => /^SPONSOR(_\d+)?_SECRET$/.test(name))
    .flatMap(([, secret]) => (secret ? [Keypair.fromSecret(secret)] : []));

export type Pool<K> = <T>(job: (key: K) => Promise<T>) => Promise<T>;

// A sponsor's transactions are numbered, so each sponsor does one job at a
// time. With several sponsors, trades do not wait for one another.
export function createPool<K>(keys: K[]): Pool<K> {
  const lanes = keys.map((key) => ({
    key,
    waiting: 0,
    last: Promise.resolve() as Promise<unknown>,
  }));
  return (job) => {
    const lane = lanes.reduce((best, next) =>
      next.waiting < best.waiting ? next : best,
    );
    lane.waiting++;
    const result = lane.last.then(() => job(lane.key));
    // A failed submission must not stall later users of the same sponsor.
    lane.last = result
      .catch(() => {})
      .finally(() => {
        lane.waiting--;
      });
    return result;
  };
}

// Next.js may load this module once per route. They must share one pool, or two
// routes could use a sponsor at the same time.
const shared = globalThis as { sponsorPool?: Pool<Keypair> };
export function sponsorPool() {
  if (!shared.sponsorPool) {
    const keys = sponsorKeys();
    if (keys.length) shared.sponsorPool = createPool(keys);
  }
  return shared.sponsorPool;
}

export function sponsoredSend() {
  const pool = sponsorPool();
  return (
    pool && ((operation: xdr.Operation) => pool((key) => send(key, operation)))
  );
}
