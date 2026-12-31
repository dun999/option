import {
  Address,
  FeeBumpTransaction,
  rpc,
  scValToNative,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { networkPassphrase, server } from "./chain";
import { network } from "./network";
import { isRecord } from "./validation";
import {
  hex,
  parseTrade,
  SIGNAL_COUNTS,
  tradeId,
  type Terms,
} from "./protocol";

// What anyone can read from the ledger about one opening, decoded from the
// submitted transaction rather than from anything the app remembers.
export type PublicLeg = {
  proofBytes: number;
  // Two notes are always spent. One of them can be empty, and nobody can tell.
  nullifiers: string[];
  change: string;
  // The proof covers every note under this root.
  root: string;
};
export type PublicOpening = {
  hash: string;
  ledger: number;
  closedAt: number;
  submitter: string;
  contract: string;
  trade: string;
  expiry: number;
  deadline: number;
  buyer: PublicLeg;
  seller: PublicLeg;
};
export type ContractCall = {
  submitter: string;
  contract: string;
  method: string;
  args: unknown[];
};

// A submitted transaction, with its envelope as base64 XDR.
export type Submission = { envelope: string; ledger: number; closedAt: number };

export function decodeCall(envelope: string): ContractCall {
  const transaction = TransactionBuilder.fromXDR(envelope, networkPassphrase);
  const inner =
    transaction instanceof FeeBumpTransaction
      ? transaction.innerTransaction
      : transaction;
  const [operation, ...rest] = inner.operations;
  if (
    rest.length ||
    operation?.type !== "invokeHostFunction" ||
    operation.func.type !== "hostFunctionTypeInvokeContract"
  )
    throw Error("Expected a single contract call");
  const { contractAddress, functionName, args } = operation.func.invokeContract;
  return {
    submitter: inner.source,
    contract: Address.fromScAddress(contractAddress).toString(),
    method: String(functionName),
    args: args.map((value) => scValToNative(value) as unknown),
  };
}

function isProofArgs(proof: unknown, signals: unknown, count: number) {
  return (
    proof instanceof Uint8Array &&
    proof.length === 256 &&
    Array.isArray(signals) &&
    signals.length === count &&
    signals.every((signal) => typeof signal === "bigint")
  );
}

export function decodeOpening({ method, args }: ContractCall) {
  const [buyerProof, buyerSignals, sellerProof, sellerSignals] = args;
  if (
    method !== "open" ||
    args.length !== 4 ||
    !isProofArgs(buyerProof, buyerSignals, SIGNAL_COUNTS.fund) ||
    !isProofArgs(sellerProof, sellerSignals, SIGNAL_COUNTS.fund)
  )
    throw Error("Expected an opening with two funding proofs");
  const [buyer, seller] = [buyerSignals, sellerSignals].map((signals) =>
    (signals as bigint[]).map(String),
  );
  // The contract enforces these too. Check them so that a mislabelled
  // transaction can never be presented as evidence.
  if (
    [0, 4, 5].some((index) => buyer[index] !== seller[index]) ||
    buyer[6] !== "0" ||
    seller[6] !== "1"
  )
    throw Error("The two funding proofs do not describe one trade");
  const leg = (proof: unknown, signals: string[]): PublicLeg => ({
    proofBytes: (proof as Uint8Array).length,
    nullifiers: signals.slice(1, 3),
    change: signals[3],
    root: signals[7],
  });
  return {
    trade: buyer[0],
    expiry: Number(buyer[4]),
    deadline: Number(buyer[5]),
    buyer: leg(buyerProof, buyer),
    seller: leg(sellerProof, seller),
  };
}

// Every other call, as labelled numbers. These are all of its arguments apart
// from the proofs, which are random points to anyone without the witness.
const LABELS: Record<string, [keyof typeof SIGNAL_COUNTS, string[]][]> = {
  spend: [
    [
      "spend",
      [
        "Nullifier 1",
        "Nullifier 2",
        "New note 1",
        "New note 2",
        "Tree root",
        "Amount paid out",
        "Bound to 1",
        "Bound to 2",
      ],
    ],
  ],
  close: [
    ["close", ["Trade", "New note 1", "New note 2", "Side", "Valid until"]],
    ["close", ["Trade", "New note 1", "New note 2", "Side", "Valid until"]],
  ],
  transfer: [
    [
      "transfer",
      [
        "Trade",
        "Becomes trade",
        "New holder's key",
        "Payment note",
        "Valid until",
      ],
    ],
    [
      "spend",
      [
        "Nullifier 1",
        "Nullifier 2",
        "New note 1",
        "New note 2",
        "Tree root",
        "Amount paid out",
        "Bound to 1",
        "Bound to 2",
      ],
    ],
  ],
  settle: [["settle", ["Trade", "New note 1", "New note 2", "Expiry"]]],
};
export function decodeSignals({ method, args }: ContractCall) {
  const proofs = LABELS[method];
  const recipient = method === "spend" ? args[0] : undefined;
  const rest = method === "spend" ? args.slice(1) : args;
  if (!proofs || rest.length !== proofs.length * 2)
    throw Error("Expected a call with proofs");
  const signals = proofs.map(([circuit, labels], index) => {
    const [proof, values] = rest.slice(index * 2);
    if (!isProofArgs(proof, values, SIGNAL_COUNTS[circuit]))
      throw Error("Expected a proof and its public numbers");
    return (values as bigint[]).map(
      (value, i): [label: string, value: string] => [labels[i], String(value)],
    );
  });
  return { recipient, signals };
}

const FAILED = "This transaction failed on the network";
const HORIZON = network.horizon + "/transactions/";
const HORIZON_TIMEOUT_MS = 15_000;

async function fromRpc(hash: string): Promise<Submission | undefined> {
  const result = await server.getTransaction(hash);
  if (result.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return;
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS)
    throw Error(FAILED);
  return {
    envelope: result.envelopeXdr.toXDR("base64"),
    ledger: result.ledger,
    closedAt: Number(result.createdAt),
  };
}

async function fromHorizon(hash: string): Promise<Submission | undefined> {
  const response = await fetch(HORIZON + hash, {
    signal: AbortSignal.timeout(HORIZON_TIMEOUT_MS),
  });
  if (response.status === 404) return;
  const body: unknown = response.ok ? await response.json() : undefined;
  if (
    !isRecord(body) ||
    typeof body.envelope_xdr !== "string" ||
    typeof body.ledger !== "number" ||
    typeof body.created_at !== "string"
  )
    throw Error(`${network.name} is not responding. Try again in a minute.`);
  if (body.successful !== true) throw Error(FAILED);
  return {
    envelope: body.envelope_xdr,
    ledger: body.ledger,
    closedAt: Date.parse(body.created_at) / 1000,
  };
}

// Public RPC drops a transaction after a week. Horizon keeps it for as long as
// the network runs, so the evidence stays readable.
export async function readCall(hash: string, sources = [fromRpc, fromHorizon]) {
  for (const source of sources) {
    const found = await source(hash);
    if (!found) continue;
    const { envelope, ledger, closedAt } = found;
    // The hash covers every byte, so neither server can substitute a record.
    const actual = TransactionBuilder.fromXDR(envelope, networkPassphrase);
    if (hex(actual.hash()) !== hash.toLowerCase())
      throw Error("The server returned a different transaction");
    return { call: decodeCall(envelope), ledger, closedAt };
  }
  throw Error(`${network.name} has no record of this transaction.`);
}

export async function readOpening(hash: string): Promise<PublicOpening> {
  const { call, ledger, closedAt } = await readCall(hash);
  const { submitter, contract } = call;
  return {
    hash,
    ledger,
    closedAt,
    submitter,
    contract,
    ...decodeOpening(call),
  };
}

// Compare a trader's own terms with the public record. The commitment must
// match, and no private amount may appear among the public numbers.
export function compareWithTerms(opening: PublicOpening, terms: Terms) {
  const { strike, quantity, premium, cap } = parseTrade(terms);
  const legs = [opening.buyer, opening.seller];
  const published = [
    opening.trade,
    String(opening.expiry),
    String(opening.deadline),
    ...legs.flatMap((leg) => [...leg.nullifiers, leg.change, leg.root]),
  ];
  const hidden = { strike, quantity, premium, cap };
  return {
    committed: opening.trade === tradeId(terms),
    published: published.length,
    exposed: Object.entries(hidden)
      .filter(([, value]) => published.includes(value))
      .map(([name]) => name),
  };
}
