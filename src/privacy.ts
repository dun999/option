import { payoutSalt } from "./protocol";
import { Keypair, Transaction, StrKey } from "@stellar/stellar-sdk";
import { calls, prepare, submit, networkPassphrase, read } from "./chain";
import {
  commitment,
  nf,
  tradeId,
  pack,
  random,
  key,
  outcome,
  now,
  type Note,
  type Terms,
  type Proof,
  type Prove,
} from "./protocol";
import deployment from "./deployment.json";
const { id } = deployment;
export type Deal = {
  terms: Terms;
  side: number;
  secret: string;
  status: number;
  change: Note;
  input: Note;
  retry?: [Proof, Proof];
  hash?: string;
  price?: string;
};
export type State = {
  address: string;
  wallet?: string;
  notes: Note[];
  deals: Deal[];
  requests: Record<string, { secret: string; privateKey: JsonWebKey }>;
  links: { label: string; code: string }[];
};
export type RequestData = { terms: Terms; publicKey: JsonWebKey };
export type Offer = { terms: Terms; proof: Proof };
export type Session = { v: State; pass: string };
const prefix = "option-" + id;
const utf = new TextEncoder();
const encode = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const decode = (s: string) =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (x) =>
    x.charCodeAt(0),
  );
async function lock(k: CryptoKey, data: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf.encode(id) },
    k,
    utf.encode(JSON.stringify(data)),
  );
  return encode(iv.buffer) + "." + encode(cipher);
}
async function unlock(k: CryptoKey, text: string) {
  const [iv, c] = text.split(".");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(iv), additionalData: utf.encode(id) },
    k,
    decode(c),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
async function derive(pass: string, salt: string) {
  const k = await crypto.subtle.importKey(
    "raw",
    utf.encode(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 600000,
      salt: utf.encode(salt),
    },
    k,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function backup({ v, pass }: Session) {
  const salt = random();
  return salt + "." + (await lock(await derive(pass, salt), v));
}
export async function restore(pass: string, raw?: string): Promise<Session> {
  const data = raw || localStorage.getItem(prefix);
  if (!data) throw Error("No local vault. Create one or import a backup.");
  const [salt, ...parts] = data.trim().split(".");
  try {
    const v = await unlock(await derive(pass, salt), parts.join("."));
    if (!StrKey.isValidEd25519PublicKey(v.address)) throw Error();
    return { v, pass };
  } catch {
    throw Error("Wrong passphrase or incompatible backup");
  }
}
export function hasVault() {
  return !!localStorage.getItem(prefix);
}
export async function persist(session: Session) {
  localStorage.setItem(prefix, await backup(session));
}
export async function create(pass: string, local: boolean): Promise<Session> {
  if (pass.length < 10) throw Error("Use at least 10 characters");
  let address: string, wallet: string | undefined;
  if (local) {
    const k = Keypair.random();
    address = k.publicKey();
    wallet = k.secret();
  } else {
    const api = await import("@stellar/freighter-api");
    const result = await api.requestAccess();
    if (!result.address)
      throw Error("Install or unlock Freighter, then connect on Testnet.");
    address = result.address;
    if ((await api.getNetwork()).networkPassphrase !== networkPassphrase)
      throw Error("Switch Freighter to Testnet first");
  }
  return {
    v: { address, wallet, notes: [], deals: [], requests: {}, links: [] },
    pass,
  };
}
export async function walletSend(v: State, deposit?: Note) {
  const t = await prepare(
    v.address,
    deposit ? calls.deposit(v.address, deposit) : calls.faucet(v.address),
  );
  if (v.wallet) {
    t.sign(Keypair.fromSecret(v.wallet));
    return submit(t);
  }
  const api = await import("@stellar/freighter-api");
  const result = await api.signTransaction(t.toXDR(), {
    networkPassphrase,
    address: v.address,
  });
  if (!result.signedTxXdr) throw Error("Signing cancelled");
  return submit(new Transaction(result.signedTxXdr, networkPassphrase));
}
export async function relay(method: string, ...args: unknown[]) {
  const response = await fetch("/api/relay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, args }),
  });
  if (response.status === 429)
    throw Error("Sponsor busy. Retry in one minute.");
  const r = await response.json();
  if (!r.hash) throw Error(r.error);
  return r.hash as string;
}
const curve = { name: "ECDH", namedCurve: "P-256" };
const aes = { name: "AES-GCM", length: 256 };
async function shared(priv: CryptoKey, pub: JsonWebKey) {
  return crypto.subtle.deriveKey(
    {
      name: "ECDH",
      public: await crypto.subtle.importKey("jwk", pub, curve, false, []),
    },
    priv,
    aes,
    false,
    ["encrypt", "decrypt"],
  );
}
// Requests use a bearer invitation. Responses can only be opened by the requester's key.
export async function request(v: State, terms: Terms) {
  const secret = random(),
    pair = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const k = await crypto.subtle.generateKey(aes, true, ["encrypt", "decrypt"]);
  const owner = key(secret);
  terms.t[6] = owner;
  v.requests[owner] = {
    secret,
    privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
  return (
    "req." +
    encode(await crypto.subtle.exportKey("raw", k)) +
    "." +
    (await lock(k, { terms, publicKey }))
  );
}
export async function offer(req: RequestData, data: Offer) {
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const k = await shared(pair.privateKey, req.publicKey);
  return (
    "offer." +
    req.terms.t[6] +
    "." +
    encode(await crypto.subtle.exportKey("raw", pair.publicKey)) +
    "." +
    (await lock(k, data))
  );
}
export async function unpack(
  v: State,
  code: string,
): Promise<{ req?: RequestData; offer?: Offer }> {
  const [kind, a, b, c, d] = code.trim().split(".");
  let value;
  if (kind === "req") {
    const k = await crypto.subtle.importKey("raw", decode(a), aes, false, [
      "decrypt",
    ]);
    value = await unlock(k, b + "." + c);
  } else if (kind === "offer" && v.requests[a]) {
    const priv = await crypto.subtle.importKey(
      "jwk",
      v.requests[a].privateKey,
      curve,
      false,
      ["deriveKey"],
    );
    const pub = await crypto.subtle.importKey(
      "raw",
      decode(b),
      curve,
      true,
      [],
    );
    value = await unlock(
      await shared(priv, await crypto.subtle.exportKey("jwk", pub)),
      c + "." + d,
    );
    if (value.terms.t[6] !== a || value.proof.s[0] !== tradeId(value.terms))
      throw Error("Unexpected quote");
  } else throw Error("Use a request or a reply addressed to this vault");
  const { t, expiry, deadline } = value.terms;
  if (
    t.length !== 9 ||
    !t.every(
      (s: unknown) => typeof s === "string" && /^(0|[1-9]\d{0,76})$/.test(s),
    ) ||
    +t[0] >= 25 ||
    +t[1] > 1 ||
    !Number.isSafeInteger(expiry) ||
    !Number.isSafeInteger(deadline) ||
    deadline <= now() ||
    expiry % 300 ||
    expiry <= deadline ||
    expiry - now() > 33 * 86400 ||
    t
      .slice(2, 6)
      .some((s: string) => +s <= 0 || +s > Number.MAX_SAFE_INTEGER) ||
    +t[4] >= +t[5]
  )
    throw Error("Expired or invalid quote");
  return kind === "req" ? { req: value } : { offer: value };
}
export const prove: Prove = async (name, w) => {
  const lib = (window as any).snarkjs;
  if (!lib) throw Error("Proof library loading. Retry in a moment.");
  return pack(
    await lib.groth16.fullProve(
      w,
      "/zk/" + name + ".wasm",
      "/zk/" + name + ".zkey",
      undefined,
      undefined,
      { singleThread: true },
    ),
  );
};
export const recent = async () => (await read(calls.recent())).map(String);
export const recipient = (v: State) => StrKey.decodeEd25519PublicKey(v.address);
export async function sync(v: State) {
  const pending: Note[] = [];
  for (const deal of v.deals) {
    const { terms, side, secret } = deal;
    deal.status = await read(calls.status(tradeId(terms)));
    if (deal.status > 0) pending.push(deal.change);
    if (deal.status === 2) {
      deal.price = String((await read(calls.batch(terms.expiry)))[+terms.t[0]]);
      pending.push({
        secret,
        salt: payoutSalt(terms),
        value: outcome(terms, deal.price, side),
      });
    }
  }
  v.notes = Array.from(
    new Map([...v.notes, ...pending].map((n) => [commitment(n), n])).values(),
  );
  const valid = await Promise.all(
    v.notes.map(
      async (n) =>
        n.value !== "0" && (await read(calls.note(commitment(n), nf(n)))),
    ),
  );
  return v.notes.filter(
    (n, i) =>
      valid[i] &&
      !v.deals.some(
        (d) =>
          !d.status &&
          d.terms.deadline > now() &&
          commitment(d.input) === commitment(n),
      ),
  );
}
