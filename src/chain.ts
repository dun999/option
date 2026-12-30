import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { parseContractError } from "./contract-errors";
import deployment from "./deployment.json";
import {
  type Note,
  type Proof,
  MARKET_COUNT,
  SIGNAL_COUNTS,
  key,
} from "./protocol";

export const server = new rpc.Server("https://soroban-testnet.stellar.org", {
  timeout: 15_000,
});
export const networkPassphrase = Networks.TESTNET;
export const contract = new Contract(deployment.id);

const u256 = (value: string) => nativeToScVal(BigInt(value), { type: "u256" });
const u64 = (value: string | number) =>
  nativeToScVal(BigInt(value), { type: "u64" });
const u32 = (value: number) => nativeToScVal(value, { type: "u32" });
const address = (value: string) => new Address(value).toScVal();

function proofArgs({ p, s }: Proof, count: number) {
  if (!/^[0-9a-f]{512}$/i.test(p) || s.length !== count)
    throw Error("Invalid proof format");
  return [
    xdr.ScVal.scvBytes(Buffer.from(p, "hex")),
    xdr.ScVal.scvVec(s.map(u256)),
  ];
}

// Keep each read's decoder alongside its call. The SDK returns untyped native
// values, and a missing or malformed result must not look like a valid balance.
export type Query<T> = {
  operation: xdr.Operation;
  decode: (value: unknown) => T;
};

function query<T>(
  operation: xdr.Operation,
  decode: Query<T>["decode"],
): Query<T> {
  return { operation, decode };
}

function decodeVector(value: unknown): bigint[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "bigint"))
    throw Error("Invalid contract vector");
  return value;
}

export const calls = {
  balance: (owner: string) =>
    query(contract.call("balance", address(owner)), (value) => {
      if (typeof value !== "bigint") throw Error("Invalid contract balance");
      return value;
    }),
  recent: () => query(contract.call("recent"), decodeVector),
  note: (id: string, nullifier: string) =>
    query(contract.call("note", u256(id), u256(nullifier)), (value) => {
      if (typeof value !== "boolean") throw Error("Invalid note status");
      return value;
    }),
  status: (id: string) =>
    query(contract.call("status", u256(id)), (value): 0 | 1 | 2 => {
      if (value !== 0 && value !== 1 && value !== 2)
        throw Error("Invalid trade status");
      return value;
    }),
  batch: (expiry: number) =>
    query(contract.call("batch", u64(expiry)), (value) => {
      const prices = decodeVector(value);
      if (prices.length !== MARKET_COUNT)
        throw Error("Incomplete oracle batch");
      return prices;
    }),

  faucet: (owner: string) => contract.call("faucet", address(owner)),
  deposit: (owner: string, note: Note) =>
    contract.call(
      "deposit",
      address(owner),
      u256(key(note.secret)),
      u256(note.salt),
      u64(note.value),
    ),
  open: (buyer: Proof, seller: Proof) =>
    contract.call(
      "open",
      ...proofArgs(buyer, SIGNAL_COUNTS.fund),
      ...proofArgs(seller, SIGNAL_COUNTS.fund),
    ),
  sample: (expiry: number, start: number, end: number) =>
    contract.call("sample", u64(expiry), u32(start), u32(end)),
  settle: (proof: Proof) =>
    contract.call("settle", ...proofArgs(proof, SIGNAL_COUNTS.settle)),
  withdraw: (to: string, proof: Proof) =>
    contract.call(
      "withdraw",
      address(to),
      ...proofArgs(proof, SIGNAL_COUNTS.exit),
    ),
};

export function tx(account: Account, operation: xdr.Operation) {
  return new TransactionBuilder(account, { fee: "10000", networkPassphrase })
    .addOperation(operation)
    .setTimeout(120)
    .build();
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// A simulation changes nothing, so it is safe to repeat. The public RPC server
// sometimes fails one, and the SDK then rejects with a plain object.
async function simulate(transaction: Transaction) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await server.simulateTransaction(transaction);
    } catch (cause) {
      if (attempt === 2)
        throw Error(
          "Stellar Testnet is not responding. Sync before you retry.",
          { cause },
        );
      await delay(500 * 2 ** attempt);
    }
  }
}

export function read<T>(request: Query<T>): Promise<T>;
export function read(request: xdr.Operation): Promise<unknown>;
export async function read(request: Query<unknown> | xdr.Operation) {
  // Read-only simulations don't require a funded source account.
  const source = new Account(
    "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "0",
  );
  const operation = "operation" in request ? request.operation : request;
  const result = await simulate(tx(source, operation));
  if (!rpc.Api.isSimulationSuccess(result) || !result.result)
    throw Error("Contract read failed");
  const value: unknown = scValToNative(result.result.retval);
  return "decode" in request ? request.decode(value) : value;
}

export const recentNotes = async () => (await read(calls.recent())).map(String);

// The contract's list of recent notes grows by 36 bytes a note until it holds
// 32. Another trader's note can land after the simulation, so leave room for a
// full list. Otherwise the transaction fails for writing more than it declared.
const SPARE_WRITE_BYTES = 32 * 36;
const SPARE_FEE = 5_000n;

export function addSpareRoom(data: SorobanDataBuilder) {
  const { resources, resourceFee } = data.build();
  return data
    .setResources(
      resources.instructions,
      resources.diskReadBytes,
      resources.writeBytes + SPARE_WRITE_BYTES,
    )
    .setResourceFee(resourceFee + SPARE_FEE);
}

export async function prepare(addr: string, operation: xdr.Operation) {
  const raw = tx(await server.getAccount(addr), operation);
  const simulation = await simulate(raw);
  if (!rpc.Api.isSimulationSuccess(simulation)) {
    const reason = "error" in simulation ? simulation.error : "";
    throw (
      parseContractError(reason) ??
      Error("Simulation failed " + reason.slice(0, 400))
    );
  }
  addSpareRoom(simulation.transactionData);
  return rpc.assembleTransaction(raw, simulation).build();
}

type Transaction = ReturnType<typeof tx>;
type SubmissionRpc = {
  sendTransaction(
    tx: Transaction,
  ): Promise<Pick<rpc.Api.SendTransactionResponse, "status" | "hash">>;
  getTransaction(
    hash: string,
  ): Promise<Pick<rpc.Api.GetTransactionResponse, "status">>;
};

function unconfirmed(hash: string, cause?: unknown) {
  return Error("Confirmation pending. Refresh before retrying. " + hash, {
    cause,
  });
}

export async function submit(
  signed: Transaction,
  client: SubmissionRpc = server,
  wait = delay,
) {
  // Only an explicit busy response permits sending the same signed envelope
  // again. A lost response could mean the network already accepted it.
  let submission;
  for (let attempt = 0; ; attempt++) {
    try {
      submission = await client.sendTransaction(signed);
    } catch (cause) {
      throw unconfirmed(Buffer.from(signed.hash()).toString("hex"), cause);
    }
    if (submission.status !== "TRY_AGAIN_LATER" || attempt === 3) break;
    await wait(2800);
  }
  const { status, hash } = submission;
  if (status !== "PENDING" && status !== "DUPLICATE")
    throw Error("Rejected " + status);

  let failures = 0;
  for (let poll = 0; poll < 50; poll++) {
    await wait(1200);
    let result;
    try {
      result = await client.getTransaction(hash);
      failures = 0;
    } catch (cause) {
      if (++failures === 3) throw unconfirmed(hash, cause);
      continue;
    }
    if (result.status === "SUCCESS") return hash;
    if (result.status === "FAILED") throw Error("Transaction failed " + hash);
  }
  throw unconfirmed(hash);
}

export async function send(
  signer: Keypair,
  operation: xdr.Operation,
  log = false,
) {
  const transaction = await prepare(signer.publicKey(), operation);
  if (log) {
    const envelope = transaction.toEnvelope();
    if (
      envelope.type === "envelopeTypeTx" &&
      envelope.v1.tx.ext.type === "sorobanData"
    )
      console.log(
        "CPU instructions",
        envelope.v1.tx.ext.sorobanData.resources.instructions,
      );
  }
  transaction.sign(signer);
  return submit(transaction);
}
