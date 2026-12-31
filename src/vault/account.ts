import {
  Asset,
  Keypair,
  Operation,
  Transaction,
  xdr,
  type Account,
} from "@stellar/stellar-sdk";
import {
  calls,
  networkPassphrase,
  prepare,
  retry,
  server,
  submit,
  tx,
} from "../chain";
import { network } from "../network";
import type { Note } from "../protocol";
import { isRecord } from "../validation";

// A Stellar account's public side: XLM for fees and real USDC. Amounts are in
// micro-units, as in the vault. Stellar itself counts one decimal more.
export const usdc = new Asset("USDC", network.usdc.issuer);
const STROOPS = 10n;
const decimal = (micros: bigint) => {
  const digits = String(micros).padStart(7, "0");
  return digits.slice(0, -6) + "." + digits.slice(-6);
};

// `usdc` is missing until the account accepts the asset, and both are missing
// until somebody creates the account.
export type Balances = { xlm?: bigint; usdc?: bigint };

export async function balances(address: string): Promise<Balances> {
  const accountId = Keypair.fromPublicKey(address).xdrAccountId();
  const result = await retry(() =>
    server.getLedgerEntries(
      xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })),
      xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({
          accountId,
          asset: usdc.toTrustLineXDRObject(),
        }),
      ),
    ),
  );
  const found: Balances = {};
  for (const { val } of result.entries) {
    if (val.type === "account")
      found.xlm = BigInt(val.account.balance) / STROOPS;
    if (val.type === "trustline")
      found.usdc = BigInt(val.trustLine.balance) / STROOPS;
  }
  return found;
}

export type Sign = (transaction: Transaction) => Promise<Transaction>;
export const signWith =
  (signer: Keypair): Sign =>
  async (transaction) => {
    transaction.sign(signer);
    return transaction;
  };

export async function deposit(address: string, note: Note, sign: Sign) {
  const transaction = await prepare(address, calls.deposit(address, note));
  return submit(await sign(transaction));
}

// What the exchange pays right now for an amount of XLM.
export async function quoteSwap(xlm: bigint) {
  const query = new URLSearchParams({
    source_asset_type: "native",
    source_amount: decimal(xlm),
    destination_assets: `${usdc.code}:${usdc.issuer}`,
  });
  const response = await fetch(
    `${network.horizon}/paths/strict-send?${query}`,
    {
      signal: AbortSignal.timeout(15_000),
    },
  );
  const body: unknown = response.ok ? await response.json() : undefined;
  const records =
    isRecord(body) && isRecord(body._embedded) && body._embedded.records;
  const [best] = Array.isArray(records) ? records : [];
  if (!isRecord(best) || typeof best.destination_amount !== "string")
    throw Error("The exchange has no USDC to sell right now. Retry shortly.");
  const path = (Array.isArray(best.path) ? best.path : []).map(
    (hop: unknown) => {
      if (!isRecord(hop)) throw Error("Invalid exchange path");
      return hop.asset_type === "native"
        ? Asset.native()
        : new Asset(String(hop.asset_code), String(hop.asset_issuer));
    },
  );
  const [whole, fraction = ""] = best.destination_amount.split(".");
  const received = BigInt(whole + fraction.padEnd(7, "0")) / STROOPS;
  return { received, path };
}

// Buy USDC with XLM on Stellar's own exchange, and accept the asset first if
// the account does not yet. It fails when the price moves by over 1%.
export async function swap(address: string, xlm: bigint, sign: Sign) {
  const [{ received, path }, held, source] = await Promise.all([
    quoteSwap(xlm),
    balances(address),
    retry<Account>(() => server.getAccount(address)),
  ]);
  const operations = [
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: decimal(xlm),
      destination: address,
      destAsset: usdc,
      destMin: decimal((received * 99n) / 100n),
      path,
    }),
  ];
  if (held.usdc === undefined)
    operations.unshift(Operation.changeTrust({ asset: usdc }));
  return submit(await sign(tx(source, ...operations)));
}

// Testnet gives every new account free XLM. Friendbot confirms before every RPC
// node has seen the account.
export async function createAccount(address: string) {
  if (!network.friendbot) throw Error(`${network.name} has no free funding.`);
  const response = await fetch(`${network.friendbot}/?addr=${address}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw Error("Friendbot is unavailable. Retry in a minute.");
  for (let attempt = 0; attempt < 10; attempt++) {
    if ((await balances(address)).xlm !== undefined) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw Error("The network has not confirmed the new account. Retry shortly.");
}

export const fromSigned = (signed: string) =>
  new Transaction(signed, networkPassphrase);
