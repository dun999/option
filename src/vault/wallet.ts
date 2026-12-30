import { Keypair, Transaction, StrKey } from "@stellar/stellar-sdk";
import {
  calls,
  prepare,
  submit,
  networkPassphrase,
  recentNotes,
  server,
} from "../chain";
import { pack, type Note, type Prove } from "../protocol";
import { type Session, type State } from "./model";
import { createRelayClient } from "./relay-client";
import { ledger } from "./sync";
import type { Client } from "./trades";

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
// Friendbot confirms before every RPC node has seen the new account.
export async function fundWallet(address: string) {
  const response = await fetch(
    "https://friendbot.stellar.org/?addr=" + address,
    { signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok)
    throw Error("Friendbot unavailable. Retry XLM funding in Vault.");
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await server.getAccount(address).catch(() => undefined)) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw Error("Testnet has not confirmed the new account. Sync and retry.");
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

declare global {
  interface Window {
    snarkjs?: Pick<typeof import("snarkjs"), "groth16">;
  }
}

const prove: Prove = async (name, w) => {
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
export const client: Client = {
  prove,
  recent: recentNotes,
  relay: createRelayClient("/api/relay"),
  ledger,
};
export const recipient = (v: State) => StrKey.decodeEd25519PublicKey(v.address);
