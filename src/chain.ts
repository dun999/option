import {
  Account,
  Address,
  Contract,
  Keypair,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { parseContractError } from "./contract-errors";
import { contractId, network } from "./network";
import { isRecord } from "./validation";
import {
  type Note,
  type Proof,
  context,
  isProof,
  isTradeStatus,
  MARKET_COUNT,
  PURPOSE,
  SIGNAL_COUNTS,
  key,
} from "./protocol";

export const server = new rpc.Server(network.rpc, { timeout: 15_000 });
export const networkPassphrase = network.passphrase;
export const contract = new Contract(contractId);

const u256 = (value: string) => nativeToScVal(BigInt(value), { type: "u256" });
const u64 = (value: string | number) =>
  nativeToScVal(BigInt(value), { type: "u64" });
const u32 = (value: number) => nativeToScVal(value, { type: "u32" });
const address = (value: string) => new Address(value).toScVal();

// A withdrawal proof names its recipient, as contracts/src/vault.rs expects.
export const recipientContext = (recipient: string) =>
  context(PURPOSE.withdrawal, new Uint8Array(address(recipient).toXDR()));

function proofArgs(proof: Proof, circuit: keyof typeof SIGNAL_COUNTS) {
  if (!isProof(proof, circuit)) throw Error("Invalid proof format");
  const { p, s } = proof;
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
  status: (id: string) =>
    query(contract.call("status", u256(id)), (value) => {
      if (!isTradeStatus(value)) throw Error("Invalid trade status");
      return value;
    }),
  holder: (id: string) =>
    query(contract.call("holder", u256(id)), (value) => {
      if (typeof value !== "bigint") throw Error("Invalid trade holder");
      return String(value);
    }),
  batch: (expiry: number) =>
    query(contract.call("batch", u64(expiry)), (value) => {
      const prices = decodeVector(value);
      if (prices.length !== MARKET_COUNT)
        throw Error("Incomplete oracle batch");
      return prices;
    }),

  deposit: (owner: string, note: Note) =>
    contract.call(
      "deposit",
      address(owner),
      u256(key(note.secret)),
      u256(note.salt),
      u64(note.value),
    ),
  spend: (to: string, proof: Proof) =>
    contract.call("spend", address(to), ...proofArgs(proof, "spend")),
  open: (buyer: Proof, seller: Proof) =>
    contract.call(
      "open",
      ...proofArgs(buyer, "fund"),
      ...proofArgs(seller, "fund"),
    ),
  close: (buyer: Proof, seller: Proof) =>
    contract.call(
      "close",
      ...proofArgs(buyer, "close"),
      ...proofArgs(seller, "close"),
    ),
  transfer: (handover: Proof, payment: Proof) =>
    contract.call(
      "transfer",
      ...proofArgs(handover, "transfer"),
      ...proofArgs(payment, "spend"),
    ),
  sample: (expiry: number, start: number, end: number) =>
    contract.call("sample", u64(expiry), u32(start), u32(end)),
  settle: (proof: Proof) =>
    contract.call("settle", ...proofArgs(proof, "settle")),
};

export function tx(account: Account, ...operations: xdr.Operation[]) {
  const builder = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase,
  });
  for (const operation of operations) builder.addOperation(operation);
  return builder.setTimeout(120).build();
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// Reads and simulations change nothing, so they are safe to repeat. The public
// RPC server sometimes fails one, and the SDK then rejects with a plain object.
const simulate = (transaction: Transaction) =>
  retry(() => server.simulateTransaction(transaction));

export async function retry<T>(request: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (cause) {
      if (attempt === 2)
        throw Error(
          `${network.name} is not responding. Sync before you retry.`,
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

// The contract keeps its lists of notes and nullifiers in numbered pages. See
// `PAGE` in contracts/src/tree.rs.
const PAGE_SIZE = 64;
const VALUE_BYTES = 36;
type List = "Leaves" | "Nullifiers";

export const storageKey = (...parts: (string | number)[]) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: contract.address().toScAddress(),
      key: xdr.ScVal.scvVec(
        parts.map((part) =>
          typeof part === "number" ? u32(part) : xdr.ScVal.scvSymbol(part),
        ),
      ),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

function pageNumber(key: xdr.LedgerKey) {
  if (key.type !== "contractData") return;
  const name: unknown = scValToNative(key.contractData.key);
  if (!Array.isArray(name) || typeof name[1] !== "number") return;
  const [list, page] = name;
  if (list === "Leaves" || list === "Nullifiers")
    return { list: list as List, page };
  return undefined;
}

// A transaction declares its storage and its size before it runs. Somebody
// else's trade can land in between and fill a page, so declare the next page
// and room for a full one as well. Otherwise one of the two would fail.
const SPARE_INSTRUCTIONS = 3_000_000;
const SPARE_FEE = 200_000n;

export function addSpareRoom(data: SorobanDataBuilder) {
  const written = data.getReadWrite();
  const known = new Set(written.map((key) => key.toXDR("base64")));
  const next = written.flatMap((key) => {
    const found = pageNumber(key);
    return found ? [storageKey(found.list, found.page + 1)] : [];
  });
  const extra = next.filter((key) => !known.has(key.toXDR("base64")));
  const { resources, resourceFee } = data.build();
  return data
    .appendFootprint([], extra)
    .setResources(
      resources.instructions + SPARE_INSTRUCTIONS,
      resources.diskReadBytes,
      resources.writeBytes + extra.length * PAGE_SIZE * VALUE_BYTES,
    )
    .setResourceFee(resourceFee + SPARE_FEE);
}

// Every page in use, for keeping them from being archived.
export async function notePages() {
  const { entries } = await retry(() =>
    server.getLedgerEntries(storageKey("Tree")),
  );
  const tree = entries[0]?.val;
  if (tree?.type !== "contractData")
    throw Error("The ledger has no vault at this address.");
  const state = treeState(scValToNative(tree.contractData.val));
  return (["Leaves", "Nullifiers"] as const).flatMap((list) =>
    Array.from({ length: Math.ceil(state[list] / PAGE_SIZE) }, (_, page) =>
      storageKey(list, page),
    ),
  );
}

type Counts = Record<List, number>;
type TreeState = Counts & { root: string };

function treeState(value: unknown): TreeState {
  if (isRecord(value)) {
    const { pairs, nullifiers, roots } = value;
    const root: unknown = Array.isArray(roots) && roots.at(-1);
    if (
      typeof pairs === "number" &&
      typeof nullifiers === "number" &&
      typeof root === "bigint"
    )
      return {
        Leaves: pairs * 2,
        Nullifiers: nullifiers,
        root: String(root),
      };
  }
  throw Error("Invalid tree state");
}

// Download every note and every spent note's nullifier, and never single
// entries, so that the server can't tell which notes this wallet holds. Entries
// never change, so continue after the ones the caller already has.
const PAGES_PER_REQUEST = 90;
const CATCH_UP_ATTEMPTS = 5;
export type Notes = Record<List, string[]> & { root: string };
export async function download(known: Counts, wait = delay): Promise<Notes> {
  const found: Record<List, string[]> = { Leaves: [], Nullifiers: [] };
  let behind = 0;
  for (;;) {
    // One request reads all of its entries from the same ledger.
    const have = (list: List) => known[list] + found[list].length;
    const lists = (["Leaves", "Nullifiers"] as const).map((list) => ({
      list,
      first: Math.floor(have(list) / PAGE_SIZE),
    }));
    const keys = lists.flatMap(({ list, first }) =>
      Array.from({ length: PAGES_PER_REQUEST }, (_, i) =>
        storageKey(list, first + i),
      ),
    );
    const result = await retry(() =>
      server.getLedgerEntries(storageKey("Tree"), ...keys),
    );
    let state: TreeState | undefined;
    const pages = new Map<string, bigint[]>();
    for (const { key, val } of result.entries) {
      if (val.type !== "contractData") continue;
      const content: unknown = scValToNative(val.contractData.val);
      const page = pageNumber(key);
      if (page) pages.set(page.list + page.page, decodeVector(content));
      else state = treeState(content);
    }
    if (!state) throw Error("The ledger has no vault at this address.");
    // The public RPC is several servers. This one has not seen the ledger that
    // an earlier answer came from.
    const { Leaves, Nullifiers } = state;
    if (have("Leaves") > Leaves || have("Nullifiers") > Nullifiers) {
      if (++behind === CATCH_UP_ATTEMPTS)
        throw Error(`${network.name} is still updating. Sync again shortly.`);
      await wait(1500);
      continue;
    }

    for (const { list, first } of lists) {
      for (let page = first; page < first + PAGES_PER_REQUEST; page++) {
        if (have(list) >= state[list]) break;
        const values = pages.get(list + page);
        const fresh = values?.slice(have(list) - page * PAGE_SIZE) ?? [];
        if (!fresh.length)
          throw Error("Part of the vault's note list is archived.");
        found[list].push(...fresh.map(String));
      }
    }
    if (lists.every(({ list }) => have(list) >= state[list]))
      return { ...found, root: state.root };
  }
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
