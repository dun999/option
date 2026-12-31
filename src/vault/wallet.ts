import { Keypair } from "@stellar/stellar-sdk";
import { pack, type Prove } from "../protocol";
import { fromSigned, signWith, type Sign } from "./account";
import { ledger } from "./ledger";
import { emptyVault, type Session, type State } from "./model";
import type { Client } from "./notes";
import { createRelayClient } from "./relay-client";
import * as varial from "./varial";

export async function create(pass: string, local: boolean): Promise<Session> {
  if (pass.length < 10) throw Error("Use at least 10 characters");
  if (!local) return { v: emptyVault(await varial.connect()), pass };
  const wallet = Keypair.random();
  return { v: emptyVault(wallet.publicKey(), wallet.secret()), pass };
}

// A local wallet signs here. Otherwise the extension asks its owner.
export const signer = ({ address, wallet }: State): Sign =>
  wallet
    ? signWith(Keypair.fromSecret(wallet))
    : async (transaction) =>
        fromSigned(await varial.sign(address, transaction.toXDR()));

declare global {
  interface Window {
    snarkjs?: Pick<typeof import("snarkjs"), "groth16">;
  }
}

const prove: Prove = async (name, witness) => {
  const lib = window.snarkjs;
  if (!lib) throw Error("Proof library loading. Retry in a moment.");
  return pack(
    await lib.groth16.fullProve(
      witness,
      `/zk/${name}.wasm`,
      `/zk/${name}.zkey`,
      undefined,
      undefined,
      { singleThread: true },
    ),
  );
};
export const client: Client = {
  prove,
  relay: createRelayClient("/api/relay"),
  ledger,
};
