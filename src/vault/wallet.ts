import { isRecord } from "../validation";
import { Keypair, Transaction, StrKey } from "@stellar/stellar-sdk";
import { calls, prepare, submit, networkPassphrase, read } from "../chain";
import { pack, type Note, type Proof, type Prove } from "../protocol";
import { type Session, type State } from "./model";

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

type RelayCommand =
  | ["open", Proof, Proof]
  | ["settle", Proof]
  | ["withdraw", string, Proof]
  | ["sample", number];

export async function relay(
  ...[method, ...args]: RelayCommand
): Promise<string> {
  const response = await fetch("/api/relay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, args }),
  });
  if (response.status === 429)
    throw Error("Sponsor busy. Retry in one minute.");
  const result: unknown = await response.json();
  if (response.ok && isRecord(result) && typeof result.hash === "string")
    return result.hash;
  if (isRecord(result) && typeof result.error === "string")
    throw Error(result.error);
  throw Error(
    "Testnet could not confirm this operation. Sync the vault and check the quote deadline before retrying.",
  );
}

declare global {
  interface Window {
    snarkjs?: Pick<typeof import("snarkjs"), "groth16">;
  }
}

export const prove: Prove = async (name, w) => {
  const lib = window.snarkjs;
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
