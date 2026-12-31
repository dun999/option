import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  commitment,
  isNote,
  isProof,
  isScalar,
  isSide,
  isTerms,
  isTradeStatus,
  key,
  matchesFunding,
  nf,
  PRICE_LIMIT,
  STATUS,
  type Note,
  type Proof,
  type Side,
  type Terms,
  type TradeStatus,
} from "../protocol";
import { isRecord } from "../validation";

// A consent to end a position early, and the note it would pay this vault. The
// other party can use it until `until`.
export type Exit = { until: number; note: Note };

// These fields are also the on-disk format.
export type Deal = {
  terms: Terms;
  side: Side;
  secret: string;
  status: TradeStatus;
  // What it took to enter: the notes to spend, the change, and the time until
  // which the other party can still complete the trade.
  inputs: Note[];
  change: Note;
  until: number;
  // An unconfirmed opening keeps both proofs, so a browser restart never has to
  // generate different change notes.
  opening?: [Proof, Proof];
  hash?: string;
  exits: Exit[];
  // The market's price at settlement, and what the position paid in the end.
  price?: string;
  received?: string;
};
// The keys to read replies to one request.
export type PendingRequest = {
  secret: string;
  privateKey: JsonWebKey;
  created: number;
};
export const providers = [
  "Varial",
  "xBull",
  "Albedo",
  "Rabet",
  "Hana",
  "Scopuly",
] as const;
export type Provider = (typeof providers)[number];

export type State = {
  address: string;
  wallet?: string;
  // Older extension backups have no provider and use Varial.
  provider?: Provider;
  notes: Note[];
  deals: Deal[];
  requests: Record<string, PendingRequest>;
  links: { label: string; code: string }[];
};
export type Session = { v: State; pass: string };

// A trader asks to open a trade on `side`, or for a price to leave one. `id` is
// a public key that also receives the payment for a position.
export type Request = {
  kind: "open" | "exit";
  id: string;
  side: Side;
  terms: Terms;
  publicKey: JsonWebKey;
};
export type Offer = { kind: "open"; side: Side; terms: Terms; proof: Proof };
// `price` is what the holder on `side` receives. The other trader closes the
// position. Anybody else takes it over with a new key and pays with a note.
export type Bid = {
  kind: "exit";
  side: Side;
  terms: Terms;
  price: string;
  until: number;
  proof: Proof;
  buyer?: { holder: string; salt: string };
};
export type Reply = Offer | Bid;

const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const optional = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value);

export const isRequest = (value: unknown): value is Request =>
  isRecord(value) &&
  (value.kind === "open" || value.kind === "exit") &&
  isScalar(value.id) &&
  isSide(value.side) &&
  isTerms(value.terms) &&
  isRecord(value.publicKey);

export function isReply(value: unknown): value is Reply {
  if (!isRecord(value) || !isSide(value.side) || !isTerms(value.terms))
    return false;
  if (value.kind === "open") return isProof(value.proof, "fund");
  const { buyer } = value;
  return (
    value.kind === "exit" &&
    isScalar(value.price) &&
    isTime(value.until) &&
    isProof(value.proof, buyer === undefined ? "close" : "spend") &&
    optional(
      buyer,
      (buyer) =>
        isRecord(buyer) && isScalar(buyer.holder) && isScalar(buyer.salt),
    )
  );
}

const isExit = (value: unknown): value is Exit =>
  isRecord(value) && isTime(value.until) && isNote(value.note);

function isOpening(value: unknown, deal: Deal): value is [Proof, Proof] {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const { terms, side, inputs, change } = deal;
  if (
    !value.every(
      (proof, index) =>
        isProof(proof, "fund") && matchesFunding(proof, terms, index),
    )
  )
    return false;
  const { s } = value[side] as Proof;
  return (
    inputs.every((note, index) => s[1 + index] === nf(note)) &&
    s[3] === commitment(change)
  );
}

function isDeal(value: unknown): value is Deal {
  if (!isRecord(value)) return false;
  const { terms, side, secret, status, inputs, change, until, exits } = value;
  return (
    isTerms(terms) &&
    isSide(side) &&
    isScalar(secret) &&
    key(secret) === terms.t[6 + side] &&
    isTradeStatus(status) &&
    Array.isArray(inputs) &&
    inputs.length > 0 &&
    inputs.length <= 2 &&
    inputs.every(isNote) &&
    isNote(change) &&
    isTime(until) &&
    Array.isArray(exits) &&
    exits.every(isExit) &&
    optional(value.opening, (opening) => isOpening(opening, value as Deal)) &&
    optional(value.hash, (hash) => typeof hash === "string") &&
    optional(value.received, isScalar) &&
    optional(
      value.price,
      (price) => isScalar(price) && BigInt(price) < PRICE_LIMIT,
    )
  );
}

const isPendingRequest = (id: string, value: unknown) =>
  isRecord(value) &&
  isScalar(value.secret) &&
  key(value.secret) === id &&
  isRecord(value.privateKey) &&
  isTime(value.created);

export function isVault(value: unknown): value is State {
  if (!isRecord(value)) return false;
  const { address, wallet, notes, deals, requests, links } = value;
  return (
    typeof address === "string" &&
    StrKey.isValidEd25519PublicKey(address) &&
    optional(
      value.provider,
      (name) => wallet === undefined && providers.some((p) => p === name),
    ) &&
    optional(
      wallet,
      (wallet) =>
        typeof wallet === "string" &&
        StrKey.isValidEd25519SecretSeed(wallet) &&
        Keypair.fromSecret(wallet).publicKey() === address,
    ) &&
    Array.isArray(notes) &&
    notes.every(isNote) &&
    Array.isArray(deals) &&
    deals.every(isDeal) &&
    isRecord(requests) &&
    Object.entries(requests).every(([id, entry]) =>
      isPendingRequest(id, entry),
    ) &&
    Array.isArray(links) &&
    links.every(
      (link) =>
        isRecord(link) &&
        typeof link.label === "string" &&
        typeof link.code === "string",
    )
  );
}

export const emptyVault = (address: string, wallet?: string): State => ({
  address,
  ...(wallet && { wallet }),
  notes: [],
  deals: [],
  requests: {},
  links: [],
});

// A deal that can no longer change needs no further reads.
export const isOver = ({ status }: Deal) =>
  status !== STATUS.unknown && status !== STATUS.open;
