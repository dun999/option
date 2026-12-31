import { Networks, StrKey } from "@stellar/stellar-sdk";
import { networkPassphrase } from "../chain";
import { network } from "../network";
import type { Provider } from "./model";
import * as varial from "./varial";

export type WalletPrompt = (controller?: AbortController) => void;

type Adapter = {
  dispose?(): void;
  connect(): Promise<string>;
  sign(address: string, xdr: string): Promise<string>;
};

// These extensions inject their own providers. Web wallets load on demand.
type Extensions = {
  rabet?: {
    connect(): Promise<{ publicKey: string }>;
    sign(xdr: string, network: "testnet"): Promise<{ xdr: string }>;
  };
  hanaWallet?: {
    stellar?: {
      getPublicKey(): Promise<string>;
      signTransaction(options: {
        xdr: string;
        accountToSign: string;
        networkPassphrase: string;
      }): Promise<string>;
    };
  };
  scopuly?: {
    requestAccess(): Promise<{ address?: string; error?: unknown }>;
    getNetwork(): Promise<{ networkPassphrase?: string; error?: unknown }>;
    signTransaction(
      xdr: string,
      options: {
        address: string;
        networkPassphrase: string;
      },
    ): Promise<{ signedTxXdr?: string; signedXDR?: string; error?: unknown }>;
  };
};

async function adapter(name: Provider): Promise<Adapter> {
  const extensions = window as Window & Extensions;
  switch (name) {
    case "Varial":
      return varial;
    case "xBull": {
      const { xBullWalletConnect } =
        await import("@creit.tech/xbull-wallet-connect");
      const bridge = new xBullWalletConnect();
      return {
        connect: () => bridge.connect(),
        sign: (address, xdr) =>
          bridge.sign({ xdr, publicKey: address, network: networkPassphrase }),
        dispose: () => bridge.closeConnections(),
      };
    }
    case "Albedo": {
      const { default: albedo } = await import("@albedo-link/intent");
      return {
        connect: async () => (await albedo.publicKey({})).pubkey,
        sign: async (pubkey, xdr) =>
          (
            await albedo.tx({
              pubkey,
              xdr,
              network: "testnet",
              submit: false,
            })
          ).signed_envelope_xdr,
      };
    }
    case "Rabet": {
      const wallet = extensions.rabet;
      if (!wallet) break;
      return {
        connect: async () => (await wallet.connect()).publicKey,
        sign: async (address, xdr) => {
          if ((await wallet.connect()).publicKey !== address)
            throw Error("Account changed");
          return (await wallet.sign(xdr, "testnet")).xdr;
        },
      };
    }
    case "Hana": {
      const wallet = extensions.hanaWallet?.stellar;
      if (!wallet) break;
      return {
        connect: () => wallet.getPublicKey(),
        sign: (accountToSign, xdr) =>
          wallet.signTransaction({ xdr, accountToSign, networkPassphrase }),
      };
    }
    case "Scopuly": {
      const wallet = extensions.scopuly;
      if (!wallet) break;
      const checkNetwork = async () => {
        const reply = await wallet.getNetwork();
        if (reply.error || reply.networkPassphrase !== networkPassphrase)
          throw Error("Check network");
      };
      return {
        async connect() {
          const reply = await wallet.requestAccess();
          if (reply.error || !reply.address) throw Error("Access denied");
          await checkNetwork();
          return reply.address;
        },
        async sign(address, xdr) {
          await checkNetwork();
          const reply = await wallet.signTransaction(xdr, {
            address,
            networkPassphrase,
          });
          if (reply.error) throw Error("Signing failed");
          return reply.signedTxXdr || reply.signedXDR || "";
        },
      };
    }
  }
  throw Error(
    `${name} not found. Enable the extension and reload, or create a local wallet.`,
  );
}

// A dismissed wallet popup must not leave the vault busy forever. Never send a
// late signature, or surface untrusted provider errors that can contain XDR.
async function request(
  name: Provider,
  run: (wallet: Adapter) => Promise<string>,
  prompt?: WalletPrompt,
) {
  if (networkPassphrase !== Networks.TESTNET)
    throw Error("Only Testnet is supported.");
  const wallet = await adapter(name);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  prompt?.(controller);
  try {
    return await Promise.race([
      run(wallet),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(), {
          once: true,
        });
      }),
    ]);
  } catch (error) {
    if (controller.signal.aborted)
      throw Error("Wallet request cancelled or timed out.");
    if (error instanceof varial.WalletError) throw error;
    throw Error(
      `${name} did not approve the request. Check your ${network.name} account and allow wallet pop-ups.`,
    );
  } finally {
    clearTimeout(timer);
    prompt?.();
    wallet.dispose?.();
  }
}

export async function connect(name: Provider, prompt?: WalletPrompt) {
  const address = await request(name, (wallet) => wallet.connect(), prompt);
  if (typeof address !== "string" || !StrKey.isValidEd25519PublicKey(address))
    throw Error(`Choose a Stellar account starting with G in ${name}.`);
  return address;
}

export const sign = (
  name: Provider,
  address: string,
  xdr: string,
  prompt?: WalletPrompt,
) => request(name, (wallet) => wallet.sign(address, xdr), prompt);
