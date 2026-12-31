import { contractId as id } from "./network";
import {
  key,
  matchesFunding,
  now,
  other,
  random,
  type Side,
  type Terms,
} from "./protocol";
import { findOpen, isFairBid } from "./vault/bids";
import {
  isReply,
  isRequest,
  isVault,
  type Reply,
  type Request,
  type Session,
  type State,
} from "./vault/model";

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

// Requests use a bearer invitation: anyone with the code can read it. Only the
// vault that asked can open the replies.
const REQUEST_LIFETIME_SECONDS = 86_400;
export async function request(
  state: State,
  kind: Request["kind"],
  side: Side,
  draft: Terms,
) {
  const secret = random();
  const id = key(secret);
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKey = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const invitationKey = await crypto.subtle.generateKey(aes, true, [
    "encrypt",
    "decrypt",
  ]);
  const terms = { ...draft, t: [...draft.t] };
  if (kind === "open") terms.t[6 + side] = id;
  const message: Request = { kind, id, side, terms, publicKey };
  const code = [
    "req",
    encode(await crypto.subtle.exportKey("raw", invitationKey)),
    await lock(invitationKey, message),
  ].join(".");
  const created = now();
  const recent = Object.entries(state.requests).filter(
    ([, entry]) => entry.created + REQUEST_LIFETIME_SECONDS > created,
  );
  const requests = {
    ...Object.fromEntries(recent),
    [id]: { secret, privateKey, created },
  };
  return { code, state: { ...state, requests } };
}

export async function reply({ id, publicKey }: Request, message: Reply) {
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const k = await shared(pair.privateKey, publicKey);
  return [
    "offer",
    id,
    encode(await crypto.subtle.exportKey("raw", pair.publicKey)),
    await lock(k, message),
  ].join(".");
}

const UNEXPECTED = "This code does not match your request.";
const MAX_TERM_SECONDS = 33 * 86_400;

async function readRequest(encoded: string, sealed: string) {
  const invitationKey = await crypto.subtle.importKey(
    "raw",
    decode(encoded),
    aes,
    false,
    ["decrypt"],
  );
  const message = await unlock(invitationKey, sealed);
  if (!isRequest(message)) throw Error(UNEXPECTED);
  const { kind, terms } = message;
  const time = now();
  if (
    terms.expiry <= time ||
    terms.expiry - time > MAX_TERM_SECONDS ||
    (kind === "open" && terms.deadline <= time)
  )
    throw Error("This request has expired.");
  return message;
}

async function readReply(
  state: State,
  id: string,
  encoded: string,
  sealed: string,
) {
  if (!Object.hasOwn(state.requests, id))
    throw Error("Use a request, or a reply to a request from this vault.");
  const { privateKey } = state.requests[id];
  const responseKey = await shared(
    await crypto.subtle.importKey("jwk", privateKey, curve, false, [
      "deriveKey",
    ]),
    await crypto.subtle.exportKey(
      "jwk",
      await crypto.subtle.importKey("raw", decode(encoded), curve, true, []),
    ),
  );
  const message = await unlock(responseKey, sealed);
  if (!isReply(message)) throw Error(UNEXPECTED);
  const { kind, terms, side, proof } = message;
  if (kind === "open") {
    if (terms.deadline <= now()) throw Error("This offer has expired.");
    if (terms.t[6 + side] !== id || !matchesFunding(proof, terms, other(side)))
      throw Error(UNEXPECTED);
  } else if (!findOpen(state, terms, side) || !(await isFairBid(id, message)))
    throw Error("This bid has expired or is for another position.");
  return message;
}

export type Message = { request: Request } | { id: string; reply: Reply };
export async function unpack(state: State, code: string): Promise<Message> {
  const [kind, ...parts] = code.trim().split(".");
  if (kind === "req" && parts.length === 3)
    return { request: await readRequest(parts[0], parts[1] + "." + parts[2]) };
  if (kind === "offer" && parts.length === 4) {
    const [id, encoded, iv, cipher] = parts;
    return {
      id,
      reply: await readReply(state, id, encoded, iv + "." + cipher),
    };
  }
  throw Error("Paste the whole request or reply code.");
}
