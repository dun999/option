import {
  Address,
  FeeBumpTransaction,
  rpc,
  scValToNative,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { networkPassphrase, server } from "./chain";
import { parseTrade, SIGNAL_COUNTS, tradeId, type Terms } from "./protocol";

// What anyone can read from the ledger about one opening, decoded from the
// submitted transaction rather than from anything the app remembers.
export type PublicLeg = {
  proofBytes: number;
  nullifier: string;
  change: string;
  candidates: string[];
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

export function decodeCall(envelope: xdr.TransactionEnvelope): ContractCall {
  const transaction = TransactionBuilder.fromXDR(
    envelope.toXDR("base64"),
    networkPassphrase,
  );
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
    [0, 3, 4].some((index) => buyer[index] !== seller[index]) ||
    buyer[5] !== "0" ||
    seller[5] !== "1"
  )
    throw Error("The two funding proofs do not describe one trade");
  const leg = (proof: unknown, signals: string[]): PublicLeg => ({
    proofBytes: (proof as Uint8Array).length,
    nullifier: signals[1],
    change: signals[2],
    candidates: signals.slice(6),
  });
  return {
    trade: buyer[0],
    expiry: Number(buyer[3]),
    deadline: Number(buyer[4]),
    buyer: leg(buyerProof, buyer),
    seller: leg(sellerProof, seller),
  };
}

export function decodeSettlement({ method, args }: ContractCall) {
  const [proof, signals] = args;
  if (
    method !== "settle" ||
    args.length !== 2 ||
    !isProofArgs(proof, signals, SIGNAL_COUNTS.settle)
  )
    throw Error("Expected a settlement with one proof");
  const [trade, buyerPayout, sellerPayout, expiry] = (signals as bigint[]).map(
    String,
  );
  return { trade, payouts: [buyerPayout, sellerPayout], expiry: +expiry };
}

export async function readCall(hash: string) {
  const result = await server.getTransaction(hash);
  if (result.status === rpc.Api.GetTransactionStatus.NOT_FOUND)
    throw Error(
      "Testnet no longer serves this transaction. Public RPC keeps about a week of history.",
    );
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS)
    throw Error("This transaction failed on Testnet");
  return {
    call: decodeCall(result.envelopeXdr),
    ledger: result.ledger,
    closedAt: Number(result.createdAt),
  };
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
    ...legs.flatMap((leg) => [leg.nullifier, leg.change, ...leg.candidates]),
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
