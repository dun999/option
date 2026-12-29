import { isRecord } from "./validation";
import {
  isFundingProof,
  random,
  key,
  matchesFunding,
  isTerms,
  now,
  parseTrade,
  type Terms,
} from "./protocol";
import {
  isVault,
  type State,
  type Session,
  type Offer,
  type RequestData,
} from "./vault/model";
import deployment from "./deployment.json";

const { id } = deployment;
const prefix = "option-" + id;
const utf = new TextEncoder();

// Keep the original base64url format even for vaults larger than the engine's
// argument limit. A single spread of the whole backup fails after many trades.
function encode(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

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
async function unlock(k: CryptoKey, text: string): Promise<unknown> {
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
  const data = raw ?? localStorage.getItem(prefix);
  if (!data) throw Error("No local vault. Create one or import a backup.");
  const [salt, iv, cipher, ...extra] = data.trim().split(".");
  try {
    if (!salt || !iv || !cipher || extra.length) throw Error();
    const v = await unlock(await derive(pass, salt), iv + "." + cipher);
    if (!isVault(v)) throw Error();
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

export async function request(state: State, draft: Terms) {
  const secret = random();
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKey = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const invitationKey = await crypto.subtle.generateKey(aes, true, [
    "encrypt",
    "decrypt",
  ]);
  const owner = key(secret);
  const terms = { ...draft, t: [...draft.t] };
  terms.t[6] = owner;
  const code = [
    "req",
    encode(await crypto.subtle.exportKey("raw", invitationKey)),
    await lock(invitationKey, { terms, publicKey }),
  ].join(".");
  const requests = { ...state.requests, [owner]: { secret, privateKey } };
  return { code, state: { ...state, requests } };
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

function checkTerms(value: unknown): asserts value is Terms {
  const time = now();
  if (
    !isTerms(value) ||
    value.deadline <= time ||
    value.expiry - time > 33 * 86400
  )
    throw Error("Expired or invalid quote");
}

export async function unpack(
  state: State,
  code: string,
): Promise<{ req: RequestData } | { offer: Offer }> {
  const parts = code.trim().split(".");
  const [kind, ownerOrKey, payload, iv, cipher] = parts;
  if (kind === "req" && parts.length === 4) {
    const invitationKey = await crypto.subtle.importKey(
      "raw",
      decode(ownerOrKey),
      aes,
      false,
      ["decrypt"],
    );
    const data = await unlock(invitationKey, payload + "." + iv);
    if (!isRecord(data) || !isRecord(data.publicKey))
      throw Error("Unexpected quote");
    checkTerms(data.terms);
    return { req: { terms: data.terms, publicKey: data.publicKey } };
  }

  if (
    kind !== "offer" ||
    parts.length !== 5 ||
    !Object.hasOwn(state.requests, ownerOrKey)
  )
    throw Error("Use a request or a reply addressed to this vault");
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    state.requests[ownerOrKey].privateKey,
    curve,
    false,
    ["deriveKey"],
  );
  const publicKey = await crypto.subtle.importKey(
    "raw",
    decode(payload),
    curve,
    true,
    [],
  );
  const responseKey = await shared(
    privateKey,
    await crypto.subtle.exportKey("jwk", publicKey),
  );
  const data = await unlock(responseKey, iv + "." + cipher);
  if (!isRecord(data) || !isFundingProof(data.proof))
    throw Error("Unexpected quote");
  checkTerms(data.terms);
  const { terms, proof } = data;
  if (
    parseTrade(terms).buyerKey !== ownerOrKey ||
    !matchesFunding(proof, terms, 1)
  )
    throw Error("Unexpected quote");
  return { offer: { terms, proof } };
}
