import assert from "node:assert/strict";
import test from "node:test";
import {
  Account,
  Keypair,
  Networks,
  Operation,
  Transaction,
} from "@stellar/stellar-sdk";
import { networkPassphrase, tx } from "../src/chain";
import { backup, restore } from "../src/privacy";
import { emptyVault, isVault, providers } from "../src/vault/model";
import { create, signer } from "../src/vault/wallet";

test("external wallets keep their provider across backup and reject conflicting keys", async () => {
  const account = Keypair.random();
  const vault = emptyVault(account.publicKey());
  assert(isVault(vault)); // Legacy Varial backup.
  for (const provider of providers) assert(isVault({ ...vault, provider }));
  assert(!isVault({ ...vault, provider: "unknown" }));
  assert(!isVault({ ...vault, provider: "Hana", wallet: account.secret() }));
  const session = {
    v: { ...vault, provider: "Hana" as const },
    pass: crypto.randomUUID(),
  };
  const saved = await restore(session.pass, await backup(session));
  assert.deepEqual(saved.v, session.v);
});

test("wallet signing accepts only the intended transaction, account and network", async () => {
  const account = Keypair.random();
  const address = account.publicKey();
  const build = (value: string) =>
    tx(
      new Account(address, "1"),
      Operation.manageData({ name: "test", value }),
    );
  const original = build("original");
  const sign = (transaction: Transaction, key = account) => {
    transaction.sign(key);
    return transaction.toXDR();
  };
  const envelope = original.toXDR();
  const signed = sign(new Transaction(envelope, networkPassphrase));
  let result = signed;
  const provider = {
    async getPublicKey() {
      return address;
    },
    async signTransaction(options: unknown) {
      assert.deepEqual(options, {
        xdr: envelope,
        accountToSign: address,
        networkPassphrase: Networks.TESTNET,
      });
      return result;
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: { hanaWallet: { stellar: provider } },
    configurable: true,
  });
  try {
    const { v } = await create(crypto.randomUUID(), "Hana");
    assert.equal(v.wallet, undefined);
    const request = signer(v);
    assert.equal((await request(original)).toXDR(), signed);
    const changed = build("changed");
    for (result of [
      envelope,
      "broken",
      sign(changed),
      sign(new Transaction(envelope, Networks.PUBLIC)),
      sign(new Transaction(envelope, networkPassphrase), Keypair.random()),
    ])
      await assert.rejects(
        request(original),
        /Invalid signature or transaction/,
      );
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("cancelling an extension prompt ignores a late connection", async () => {
  let complete!: (value: { publicKey: string }) => void;
  const pending = new Promise<{ publicKey: string }>((resolve) => {
    complete = resolve;
  });
  Object.defineProperty(globalThis, "window", {
    value: { rabet: { connect: () => pending } },
    configurable: true,
  });
  try {
    const request = create(crypto.randomUUID(), "Rabet", (controller) => {
      if (controller) queueMicrotask(() => controller.abort());
    });
    await assert.rejects(request, /cancelled/);
    complete({ publicKey: Keypair.random().publicKey() });
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});
