import { Keypair } from "@stellar/stellar-sdk";
import { pack, type Prove } from "../protocol";
import { fromSigned, signWith, type Sign } from "./account";
import { ledger } from "./ledger";
import { emptyVault, type Provider, type Session, type State } from "./model";
import type { Client } from "./notes";
import { createRelayClient } from "./relay-client";
import * as external from "./providers";

export async function create(
  pass: string,
  kind: Provider | "Local",
  prompt?: external.WalletPrompt,
): Promise<Session> {
  if (pass.length < 10) throw Error("Use at least 10 characters");
  if (kind !== "Local")
    return {
      v: {
        ...emptyVault(await external.connect(kind, prompt)),
        provider: kind,
      },
      pass,
    };
  const wallet = Keypair.random();
  return { v: emptyVault(wallet.publicKey(), wallet.secret()), pass };
}

// Only submit the exact transaction we built, signed for this account and network.
export const signer = (
  { address, wallet, provider = "Varial" }: State,
  prompt?: external.WalletPrompt,
): Sign => {
  if (wallet) return signWith(Keypair.fromSecret(wallet));
  return async (transaction) => {
    const xdr = await external.sign(
      provider,
      address,
      transaction.toXDR(),
      prompt,
    );
    try {
      const signed = fromSigned(xdr);
      const expected = transaction.hash();
      const account = Keypair.fromPublicKey(address);
      if (
        signed.source === address &&
        signed.hash().every((byte, i) => byte === expected[i]) &&
        signed.signatures.some((s) => account.verify(expected, s.signature))
      )
        return signed;
    } catch {
      // A malformed reply must not expose the returned envelope in an error.
    }
    throw Error(
      `Invalid signature or transaction from ${provider}. Check the account and Testnet network.`,
    );
  };
};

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
