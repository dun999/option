import type { CircuitSignals } from "snarkjs";
import { poseidon1, poseidon2, poseidon3, poseidon6 } from "poseidon-lite";
export const tickers =
  "BTC ETH XLM SOL XRP ADA AVAX DOT LINK ATOM UNI DAI USDC USDT EURC MATIC EUR GBP CHF CAD MXN ARS BRL THB XAU".split(
    " ",
  );
export const scale = 1000000n;
export const fmt = (v: string | bigint) => Number(v) / 1e6;
export const units = (x: number) => BigInt(Math.round(x * 1e6)).toString();
export const now = () => Math.floor(Date.now() / 1000);
export type Terms = { t: string[]; expiry: number; deadline: number };
export type Note = { secret: string; salt: string; value: string };
export type Proof = { p: string; s: string[] };
export type Prove = (
  name: string,
  witness: CircuitSignals,
) => Promise<Proof>;
export const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const random = () =>
  BigInt("0x" + hex(crypto.getRandomValues(new Uint8Array(31)))).toString();
export const key = (secret: string) => poseidon1([secret]).toString();
export const newNote = (value: string) => ({
  secret: random(),
  salt: BigInt.asUintN(128, BigInt(random())).toString(),
  value,
});
export const commitment = (n: Note) =>
  poseidon3([key(n.secret), n.salt, n.value]).toString();
export const nf = (n: Note) => poseidon2([n.secret, commitment(n)]).toString();
export const tradeId = ({ t, expiry, deadline }: Terms) =>
  poseidon6([
    poseidon6(t.slice(0, 6)),
    ...t.slice(6),
    expiry,
    deadline,
  ]).toString();
export function pack({ proof, publicSignals }: any): Proof {
  const words = [
    ...proof.pi_a.slice(0, 2),
    ...proof.pi_b.slice(0, 2).flatMap(([a, b]: string[]) => [b, a]),
    ...proof.pi_c.slice(0, 2),
  ];
  return {
    p: words.map((n) => BigInt(n).toString(16).padStart(64, "0")).join(""),
    s: publicSignals.map(String),
  };
}
function spend(note: Note, recent: string[]) {
  const id = commitment(note);
  const others = Array.from(new Set(recent.filter((n) => n !== id)));
  const pick = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const ring = [id];
  while (ring.length < 4)
    ring.push(others.length ? others.splice(pick() % others.length, 1)[0] : id);
  for (let i = 3; i > 0; i--) {
    const j = pick() % (i + 1);
    [ring[i], ring[j]] = [ring[j], ring[i]];
  }
  return { ...note, ring };
}
export async function fund(
  prove: Prove,
  terms: Terms,
  side: number,
  n: Note,
  recent: string[],
) {
  const value = BigInt(n.value) - BigInt(terms.t[4 + side]);
  if (value < 0n) throw Error("Choose a larger shielded note");
  const change = newNote(String(value));
  const proof = await prove("fund", {
    ...terms,
    side,
    ...spend(n, recent),
    changeKey: key(change.secret),
    changeSalt: change.salt,
  });
  if (proof.s[0] !== tradeId(terms) || proof.s[2] !== commitment(change))
    throw Error("Funding proof mismatch");
  return { proof, change };
}
export function outcome({ t }: Terms, price: string, side: number) {
  const [, , strike, quantity, premium, cap] = t.map(BigInt);
  const raw =
    ((BigInt(price) - strike) * (t[1] === "1" ? -1n : 1n) * quantity) / scale;
  const payout =
    price === "0" ? premium : raw < 0n ? 0n : raw > cap ? cap : raw;
  return (side === 0 ? payout : cap + premium - payout).toString();
}
export async function settle(prove: Prove, terms: Terms, prices: string[]) {
  if (BigInt(prices[+terms.t[0]]) >= 1n << 60n)
    throw Error("Oracle observation pending. Retry after the next ledger.");
  const proof = await prove("settle", { ...terms, prices });
  return { p: proof.p, s: proof.s.slice(0, 5) };
}
export async function exit(
  prove: Prove,
  n: Note,
  recent: string[],
  pk: Uint8Array,
) {
  const recipient = [pk.slice(0, 16), pk.slice(16)].map((a) =>
    BigInt("0x" + hex(a)).toString(),
  );
  return prove("exit", { ...spend(n, recent), recipient });
}
export const payoutSalt = (t: Terms) =>
  (BigInt(tradeId(t)) + (1n << 128n)).toString();
