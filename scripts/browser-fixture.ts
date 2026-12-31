import assert from "node:assert/strict";
import {
  Account,
  nativeToScVal,
  scValToNative,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import type { Page } from "playwright";
import { networkPassphrase, tx } from "../src/chain";
import { createDealer } from "../src/dealer/dealer";
import { Refusal } from "../src/dealer/policy";
import type { Data, PricePoint } from "../src/market-data";
import { network } from "../src/network";
import { hex, now, tickers, units } from "../src/protocol";
import { prove } from "../src/server/prover";
import { operationOf, parseCommand } from "../src/server/relay";
import { usdc } from "../src/vault/account";
import type { State } from "../src/vault/model";
import { createSimulation } from "../tests/simulation";
import { verifyProof } from "../tests/verify";
import { profiles } from "./env";

const SPONSOR = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const SPOT = 45_000;
const STROOPS = 10_000_000n;
// The SDK also decodes these two parts of a receipt. Neither holds anything
// here: a successful result without operations, and empty metadata.
const EMPTY_RESULT = Buffer.from(
  "64".padStart(16, "0") + "0".repeat(24),
  "hex",
);
const EMPTY_META = Buffer.from("3".padStart(8, "0") + "0".repeat(40), "hex");

// Every market but the one the oracle never prices.
export function markets(): Data {
  const time = Date.now();
  const listed = tickers.filter((ticker) => ticker !== "MATIC");
  const priced = <T>(value: (ticker: string, index: number) => T) =>
    Object.fromEntries(
      listed.map((ticker, index) => [ticker, value(ticker, index)]),
    );
  return {
    series: priced((ticker, index) =>
      Array.from({ length: 40 }, (_, age): PricePoint => {
        const base = ticker === "BTC" ? SPOT : 1 + index;
        const drift = age === 39 ? 0 : Math.sin(age + index) / 200;
        return [time - (39 - age) * 300_000, base * (1 + drift)];
      }),
    ),
    volatility: priced(() => ({ recent: 0.5, typical: 0.6 })),
  };
}

type Wallet = { xlm: bigint; usdc?: bigint };

// A Stellar network in memory: accounts, the exchange, the vault contract's
// rules and the fee relay. The website, wallets, encryption, proofs, their
// verification and both dealers are the real code.
export function offlineNetwork() {
  const simulation = createSimulation({ now, verify: verifyProof });
  simulation.setPrice(0, units(SPOT));
  const wallets = new Map<string, Wallet>();
  const envelopes = new Map<string, string>();
  let sequence = 0;

  function record(transaction: ReturnType<typeof tx>) {
    const hash = hex(transaction.hash());
    envelopes.set(hash, transaction.toXDR());
    return hash;
  }
  async function sponsored(input: { method: string; args: unknown[] }) {
    const command = parseCommand(input, now());
    await simulation.relay(...command);
    const source = new Account(SPONSOR, String(sequence++));
    return record(tx(source, operationOf(command)));
  }

  const dealers = profiles().map((profile) => {
    let state: State | undefined;
    let balance = BigInt(units(10_000));
    const dealer = createDealer({
      profile,
      account: {
        address: SPONSOR,
        balance: async () => balance,
        async deposit(note) {
          balance -= BigInt(note.value);
          simulation.deposit(note);
        },
      },
      client: {
        prove,
        relay: (...[method, ...args]) => sponsored({ method, args }),
        ledger: simulation.ledger(),
      },
      market: async () => ({
        data: markets(),
        live: { BTC: SPOT },
        time: Date.now(),
      }),
      store: {
        load: () => state,
        save: (next) => {
          state = next;
        },
      },
      now,
      log() {},
    });
    return { profile, dealer };
  });
  // A few rounds turn a dealer's dollars into several private notes.
  const maintain = (rounds = 1) =>
    Promise.all(
      dealers.map(async ({ dealer }) => {
        for (let round = 0; round < rounds; round++) await dealer.maintain();
      }),
    );

  async function ledgerEntry(key: xdr.LedgerKey) {
    if (key.type === "contractData") {
      const { contract, durability } = key.contractData;
      const [name, page] = scValToNative(key.contractData.key);
      const { Leaves, Nullifiers, root } = await simulation.source.download({
        Leaves: 0,
        Nullifiers: 0,
      });
      const vector = (values: string[]) =>
        xdr.ScVal.scvVec(
          values.map((value) => nativeToScVal(BigInt(value), { type: "u256" })),
        );
      const list = (name === "Leaves" ? Leaves : Nullifiers).slice(
        page * 64,
        page * 64 + 64,
      );
      if (name !== "Tree" && !list.length) return;
      const val =
        name === "Tree"
          ? nativeToScVal({
              nullifiers: xdr.ScVal.scvU32(Nullifiers.length),
              pairs: xdr.ScVal.scvU32(Leaves.length / 2),
              roots: vector([root]),
            })
          : vector(list);
      return xdr.LedgerEntryData.contractData(
        new xdr.ContractDataEntry({
          ext: xdr.ExtensionPoint.v0(),
          contract,
          key: key.contractData.key,
          durability,
          val,
        }),
      );
    }
    if (key.type === "account") {
      const { accountId } = key.account;
      const wallet = wallets.get(accountOf(accountId));
      if (!wallet) return;
      return xdr.LedgerEntryData.account(
        new xdr.AccountEntry({
          accountId,
          balance: wallet.xlm,
          seqNum: 1n,
          numSubEntries: 0,
          inflationDest: null,
          flags: 0,
          homeDomain: "",
          thresholds: new Uint8Array([1, 0, 0, 0]),
          signers: [],
          ext: xdr.AccountEntryExt.v0(),
        }),
      );
    }
    assert(key.type === "trustline");
    const { accountId, asset } = key.trustLine;
    const held = wallets.get(accountOf(accountId))?.usdc;
    if (held === undefined) return;
    return xdr.LedgerEntryData.trustline(
      new xdr.TrustLineEntry({
        accountId,
        asset,
        balance: held,
        limit: 2n ** 62n,
        flags: 1,
        ext: xdr.TrustLineEntryExt.v0(),
      }),
    );
  }

  async function simulate(envelope: string) {
    const { method, args } = contractCall(parse(envelope).operations[0]);
    const [id] = args;
    switch (method) {
      case "status":
        return nativeToScVal(await simulation.source.status(String(id)), {
          type: "u32",
        });
      case "holder":
        return nativeToScVal(
          BigInt(await simulation.source.holder(String(id))),
          {
            type: "u256",
          },
        );
      case "batch":
        return xdr.ScVal.scvVec(
          (await simulation.source.prices(Number(id))).map((price) =>
            nativeToScVal(price, { type: "u64" }),
          ),
        );
      case "deposit":
        return xdr.ScVal.scvVoid();
      default:
        throw Error("Unexpected contract call: " + method);
    }
  }

  // What a wallet signs and pays for itself: exchanges and deposits.
  function execute(envelope: string) {
    const transaction = parse(envelope);
    assert(transaction.signatures.length === 1, "Expected a signature");
    const wallet = wallets.get(transaction.source);
    assert(wallet, "Unknown account");
    for (const operation of transaction.operations) {
      if (operation.type === "changeTrust") {
        wallet.usdc ??= 0n;
      } else if (operation.type === "pathPaymentStrictSend") {
        assert(wallet.usdc !== undefined && operation.destAsset.equals(usdc));
        const sent = BigInt(units(operation.sendAmount)) * 10n;
        assert(sent < wallet.xlm, "Not enough XLM");
        wallet.xlm -= sent;
        wallet.usdc += sent / 2n;
      } else {
        const { method, args } = contractCall(operation);
        assert.equal(method, "deposit");
        const [from, owner, salt, value] = args.map(String);
        assert.equal(from, transaction.source);
        const paid = BigInt(value) * 10n;
        assert(wallet.usdc !== undefined && paid <= wallet.usdc, "No USDC");
        wallet.usdc -= paid;
        simulation.receive({ owner, salt, value });
      }
    }
    return record(transaction);
  }

  async function rpc(
    method: string,
    params: { transaction: string; keys: string[]; hash: string },
  ) {
    switch (method) {
      case "getLedgerEntries": {
        const found = await Promise.all(
          params.keys.map(async (key) => ({
            key,
            entry: await ledgerEntry(xdr.LedgerKey.fromXDR(key, "base64")),
          })),
        );
        return {
          entries: found.flatMap(({ key, entry }) =>
            entry
              ? [{ key, xdr: entry.toXDR("base64"), lastModifiedLedgerSeq: 1 }]
              : [],
          ),
        };
      }
      case "simulateTransaction": {
        const value = await simulate(params.transaction);
        return {
          minResourceFee: "0",
          transactionData: new SorobanDataBuilder().build().toXDR("base64"),
          results: [{ auth: [], xdr: value.toXDR("base64") }],
        };
      }
      case "sendTransaction":
        return { status: "PENDING", hash: execute(params.transaction) };
      case "getTransaction":
        return {
          status: "SUCCESS",
          ledger: 1,
          createdAt: String(now()),
          envelopeXdr: envelopes.get(params.hash),
          resultXdr: EMPTY_RESULT.toString("base64"),
          resultMetaXdr: EMPTY_META.toString("base64"),
        };
      default:
        throw Error("Unexpected RPC method: " + method);
    }
  }

  const exchange = (url: URL) => ({
    _embedded: {
      records: [
        {
          destination_amount: String(
            Number(url.searchParams.get("source_amount")) / 2,
          ),
          path: [],
        },
      ],
    },
  });
  const quotes = (code: string) =>
    Promise.all(
      dealers.map(async ({ profile, dealer }) => {
        await dealer.maintain();
        const answer = await dealer.quote(code).then(
          (code) => ({ code }),
          (error) => {
            if (error instanceof Refusal) return { error: error.message };
            throw error;
          },
        );
        return { dealer: profile.name, ...answer };
      }),
    );

  // Answer everything a page asks for outside its own files.
  async function connect(page: Page, origin: string) {
    const [node, horizon, friendbot] = [
      network.rpc,
      network.horizon,
      network.friendbot,
    ].map((url) => new URL(url).origin);
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      try {
        if (url.origin === node) {
          const { id, method, params } = request.postDataJSON();
          const result = { latestLedger: 1, ...(await rpc(method, params)) };
          return await route.fulfill({ json: { jsonrpc: "2.0", id, result } });
        }
        if (url.origin === horizon && url.pathname.startsWith("/paths/"))
          return await route.fulfill({ json: exchange(url) });
        if (url.origin === friendbot) {
          const address = url.searchParams.get("addr")!;
          assert(!wallets.has(address));
          wallets.set(address, { xlm: 10_000n * STROOPS });
          return await route.fulfill({ json: {} });
        }
        if (url.origin !== new URL(origin).origin) return await route.abort();
        if (url.pathname === "/api/markets")
          return await route.fulfill({ json: markets() });
        if (url.pathname === "/api/dealers") {
          if (request.method() === "POST")
            return await route.fulfill({
              json: await quotes(request.postDataJSON().code),
            });
          const status = dealers.map(({ profile, dealer }) => ({
            ...profile,
            ready: dealer.ready(),
          }));
          return await route.fulfill({ json: status });
        }
        if (url.pathname === "/api/relay") {
          const hash = await sponsored(request.postDataJSON());
          return await route.fulfill({ json: { hash } });
        }
      } catch (error) {
        console.error("Simulated network:", url.pathname, error);
        return route.fulfill({
          status: 503,
          json: { error: error instanceof Error ? error.message : "Fault" },
        });
      }
      assert(!url.pathname.startsWith("/api/"));
      return route.continue();
    });
  }
  // Withdrawals leave the vault for a public account.
  const paid = (address: string) =>
    simulation.paid
      .filter(({ to }) => to === address)
      .reduce((sum, { amount }) => sum + amount, 0n);

  return { connect, maintain, paid, setPrice: simulation.setPrice };
}

const accountOf = ({ ed25519 }: xdr.PublicKey) =>
  StrKey.encodeEd25519PublicKey(ed25519.toBytes());
const parse = (envelope: string) =>
  new Transaction(envelope, networkPassphrase);

function contractCall(operation: Transaction["operations"][number]) {
  assert(operation.type === "invokeHostFunction");
  assert(operation.func.type === "hostFunctionTypeInvokeContract");
  const { functionName, args } = operation.func.invokeContract;
  return {
    method: String(functionName),
    args: args.map((value): unknown => scValToNative(value)),
  };
}
