import { isRecord } from "../validation";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  isTerms,
  isScalar,
  isNote,
  isFundingProof,
  matchesFunding,
  key,
  commitment,
  nf,
  PRICE_LIMIT,
  type Terms,
  type Note,
  type Proof,
} from "../protocol";

// These fields are also the on-disk format. An unconfirmed opening retains both
// proofs so a browser restart never requires generating different change notes.
export type Deal = {
  terms: Terms;
  side: 0 | 1;
  secret: string;
  status: 0 | 1 | 2;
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

function isDeal(value: unknown): value is Deal {
  if (!isRecord(value)) return false;
  const { terms, side, secret, status, change, input, retry, hash, price } =
    value;
  return (
    isTerms(terms) &&
    (side === 0 || side === 1) &&
    isScalar(secret) &&
    key(secret) === terms.t[6 + side] &&
    (status === 0 || status === 1 || status === 2) &&
    isNote(change) &&
    isNote(input) &&
    (retry === undefined ||
      (Array.isArray(retry) &&
        retry.length === 2 &&
        side === 0 &&
        isFundingProof(retry[0]) &&
        isFundingProof(retry[1]) &&
        matchesFunding(retry[0], terms, 0) &&
        matchesFunding(retry[1], terms, 1) &&
        retry[0].s[1] === nf(input) &&
        retry[0].s[2] === commitment(change))) &&
    (hash === undefined || typeof hash === "string") &&
    (price === undefined || (isScalar(price) && BigInt(price) < PRICE_LIMIT))
  );
}

export function isVault(value: unknown): value is State {
  if (!isRecord(value)) return false;
  const { address, wallet, notes, deals, requests, links } = value;
  return (
    typeof address === "string" &&
    StrKey.isValidEd25519PublicKey(address) &&
    (wallet === undefined ||
      (typeof wallet === "string" &&
        StrKey.isValidEd25519SecretSeed(wallet) &&
        Keypair.fromSecret(wallet).publicKey() === address)) &&
    Array.isArray(notes) &&
    notes.every(isNote) &&
    Array.isArray(deals) &&
    deals.every(isDeal) &&
    isRecord(requests) &&
    Object.entries(requests).every(
      ([owner, entry]) =>
        isRecord(entry) &&
        isScalar(entry.secret) &&
        key(entry.secret) === owner &&
        isRecord(entry.privateKey),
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
