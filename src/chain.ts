import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import deployment from "./deployment.json";
import { type Proof, type Note, key } from "./protocol";
export const server = new rpc.Server("https://soroban-testnet.stellar.org");
export const networkPassphrase = Networks.TESTNET;
export const contract = new Contract(deployment.id);
const u = (x: any) => nativeToScVal(BigInt(x), { type: "u256" });
const time = (x: number) => nativeToScVal(BigInt(x), { type: "u64" });
const i = (x: number) => nativeToScVal(x, { type: "u32" });
const address = (x: string) => new Address(x).toScVal();
function args({ p, s }: Proof) {
  if (!/^[0-9a-f]{512}$/.test(p) || s.length > 10)
    throw Error("Invalid proof format");
  return [
    xdr.ScVal.scvBytes(Buffer.from(p, "hex")),
    xdr.ScVal.scvVec(s.map(u)),
  ];
}
export const calls = {
  faucet: (a: string) => contract.call("faucet", address(a)),
  balance: (a: string) => contract.call("balance", address(a)),
  deposit: (a: string, n: Note) =>
    contract.call(
      "deposit",
      address(a),
      u(key(n.secret)),
      u(n.salt),
      time(Number(n.value)),
    ),
  recent: () => contract.call("recent"),
  note: (id: string, nf: string) => contract.call("note", u(id), u(nf)),
  status: (id: string) => contract.call("status", u(id)),
  open: (b: Proof, s: Proof) => contract.call("open", ...args(b), ...args(s)),
  sample: (expiry: number, a: number, b: number) =>
    contract.call("sample", time(expiry), i(a), i(b)),
  batch: (expiry: number) => contract.call("batch", time(expiry)),
  settle: (p: Proof) => contract.call("settle", ...args(p)),
  withdraw: (a: string, p: Proof) =>
    contract.call("withdraw", address(a), ...args(p)),
};
export function tx(a: Account, op: xdr.Operation) {
  return new TransactionBuilder(a, { fee: "10000", networkPassphrase })
    .addOperation(op)
    .setTimeout(120)
    .build();
}
export async function read(op: xdr.Operation) {
  const dummy = new Account(
    "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "0",
  );
  const res = await server.simulateTransaction(tx(dummy, op));
  if (!rpc.Api.isSimulationSuccess(res) || !res.result)
    throw Error("Contract read failed");
  return scValToNative(res.result.retval);
}
export async function prepare(addr: string, op: xdr.Operation) {
  const raw = tx(await server.getAccount(addr), op);
  const sim = await server.simulateTransaction(raw);
  if (!rpc.Api.isSimulationSuccess(sim))
    throw Error(
      "Simulation failed " + ("error" in sim ? sim.error.slice(0, 400) : ""),
    );
  return rpc.assembleTransaction(raw, sim).build();
}
export async function submit(signed: ReturnType<typeof tx>) {
  let r = await server.sendTransaction(signed);
  for (let retry = 0; retry < 3 && r.status === "TRY_AGAIN_LATER"; retry++) {
    await new Promise((r) => setTimeout(r, 2800));
    r = await server.sendTransaction(signed);
  }
  if (r.status !== "PENDING" && r.status !== "DUPLICATE")
    throw Error("Rejected " + r.status);
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    const res = await server.getTransaction(r.hash);
    if (res.status === "SUCCESS") return r.hash;
    if (res.status === "FAILED") throw Error("Transaction failed " + r.hash);
  }
  throw Error("Confirmation pending. Refresh before retrying. " + r.hash);
}
export async function send(k: Keypair, op: xdr.Operation, log = false) {
  const t = await prepare(k.publicKey(), op);
  if (log)
    console.log(
      "CPU instructions",
      (t.toEnvelope() as any).v1.tx.ext.sorobanData.resources.instructions,
    );
  t.sign(k);
  return submit(t);
}
