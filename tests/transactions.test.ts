import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  Account,
  Keypair,
  nativeToScVal,
  rpc,
  SorobanDataBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import {
  addSpareRoom,
  calls,
  download,
  read,
  server,
  storageKey,
  submit,
  tx,
} from "../src/chain";
import { ContractError } from "../src/contract-errors";
import { decodeCall } from "../src/evidence";
import { MARKET_COUNT, PRICE_LIMIT, SIGNAL_COUNTS } from "../src/protocol";
import { createRelay } from "../src/server/relay";
import { createKeeper, scheduleSnapshot } from "../src/server/snapshots";
import { createPool } from "../src/server/sponsors";

function envelope() {
  const signer = Keypair.random();
  const transaction = tx(
    new Account(signer.publicKey(), "0"),
    calls.status("1").operation,
  );
  transaction.sign(signer);
  return transaction;
}
const noWait = async () => {};
const expiry = 1_800_000_000;

const PAGE_BYTES = 64 * 36;

test("a trade that lands first cannot fill up another transaction's storage", () => {
  const simulated = new SorobanDataBuilder()
    .setResources(3_836_096, 0, 5000)
    .setResourceFee(315_743)
    .setReadWrite([
      storageKey("Tree"),
      storageKey("Leaves", 0),
      storageKey("Nullifiers", 3),
      storageKey("Nullifiers", 4),
    ]);
  const spare = addSpareRoom(simulated);
  const { resources, resourceFee } = spare.build();
  // The next page of each list is declared once, with room to fill it.
  const declared = spare.getReadWrite().map((entry) => entry.toXDR("base64"));
  assert.deepEqual(
    declared.slice(4),
    [storageKey("Leaves", 1), storageKey("Nullifiers", 5)].map((entry) =>
      entry.toXDR("base64"),
    ),
  );
  assert.equal(resources.writeBytes, 5000 + 2 * PAGE_BYTES);
  assert(resources.instructions > 3_836_096);
  assert(resourceFee > 315_743n);
});

test("RPC decoders distinguish a missing result from a real zero", () => {
  assert.equal(calls.status("1").decode(0), 0);
  assert.equal(calls.status("1").decode(4), 4);
  assert.equal(calls.holder("1").decode(0n), "0");
  assert.throws(() => calls.holder("1").decode(undefined));
  assert.throws(() => calls.status("1").decode(undefined));
  assert.throws(() => calls.status("1").decode(5));
  assert.throws(() => calls.batch(expiry).decode([0n]));
  assert.throws(() => calls.batch(expiry).decode(Array(MARKET_COUNT).fill(0)));
});

test("the note list is downloaded in whole pages and continued later", async (t) => {
  // A ledger that stores the lists the way the contract does.
  const lists = {
    Leaves: Array.from({ length: 6200 }, (_, i) => BigInt(i + 1)),
    Nullifiers: Array.from({ length: 70 }, (_, i) => BigInt(i + 9000)),
  };
  let archived = "";
  const entries = new Map<string, xdr.ScVal>();
  const store = () => {
    entries.clear();
    const tree = {
      nullifiers: xdr.ScVal.scvU32(lists.Nullifiers.length),
      pairs: xdr.ScVal.scvU32(lists.Leaves.length / 2),
      roots: vector([1n, 77n]),
    };
    entries.set(storageKey("Tree").toXDR("base64"), nativeToScVal(tree));
    for (const [name, values] of Object.entries(lists))
      for (let page = 0; page * 64 < values.length; page++)
        entries.set(
          storageKey(name, page).toXDR("base64"),
          vector(values.slice(page * 64, page * 64 + 64)),
        );
    entries.delete(archived);
  };
  const vector = (values: bigint[]) =>
    xdr.ScVal.scvVec(
      values.map((value) => nativeToScVal(value, { type: "u256" })),
    );
  const requests: number[] = [];
  t.mock.method(
    server,
    "getLedgerEntries",
    async (...keys: ReturnType<typeof storageKey>[]) => {
      assert(keys.length <= 200, "the network's limit");
      requests.push(keys.length);
      return {
        latestLedger: 1,
        entries: keys.flatMap((entry) => {
          const value = entries.get(entry.toXDR("base64"));
          if (!value || entry.type !== "contractData") return [];
          const val = xdr.LedgerEntryData.contractData(
            new xdr.ContractDataEntry({
              ext: xdr.ExtensionPoint.v0(),
              contract: entry.contractData.contract,
              key: entry.contractData.key,
              durability: entry.contractData.durability,
              val: value,
            }),
          );
          return [{ key: entry, val }];
        }),
      };
    },
  );

  store();
  const all = await download({ Leaves: 0, Nullifiers: 0 });
  assert.deepEqual(all.Leaves, lists.Leaves.map(String));
  assert.deepEqual(all.Nullifiers, lists.Nullifiers.map(String));
  assert.equal(all.root, "77");
  assert.equal(requests.length, 2);

  lists.Leaves.push(5n, 6n);
  store();
  const more = await download({ Leaves: 6200, Nullifiers: 70 });
  assert.deepEqual([more.Leaves, more.Nullifiers], [["5", "6"], []]);
  assert.equal(requests.length, 3);

  // A server that is behind is asked again until it catches up.
  let waits = 0;
  const missed = lists.Leaves.splice(-2);
  store();
  const caughtUp = await download(
    { Leaves: 6202, Nullifiers: 70 },
    async () => {
      if (++waits === 3) lists.Leaves.push(...missed);
      store();
    },
  );
  assert.equal(waits, 3);
  assert.deepEqual(caughtUp.Leaves, []);
  await assert.rejects(
    download({ Leaves: 9000, Nullifiers: 70 }, noWait),
    /still updating/,
  );

  archived = storageKey("Leaves", 2).toXDR("base64");
  store();
  await assert.rejects(download({ Leaves: 0, Nullifiers: 0 }), /archived/);
});

test("a brief RPC fault is retried and a lasting one is explained", async (t) => {
  // The SDK rejects with the server's reply itself, which is not an Error.
  const fault = { code: -32603, message: "internal error" };
  let faults = 1;
  const simulation = t.mock.method(server, "simulateTransaction", async () => {
    if (faults-- > 0) throw fault;
    return {
      latestLedger: 1,
      transactionData: new SorobanDataBuilder(),
      result: { retval: nativeToScVal(5n, { type: "u64" }) },
    };
  });
  const { operation } = calls.status("1");
  assert.equal(await read(operation), 5n);
  assert.equal(simulation.mock.callCount(), 2);

  faults = Infinity;
  await assert.rejects(read(operation), /Testnet is not responding/);
  assert.equal(simulation.mock.callCount(), 5);
});

test("explicit busy replies can be retried, then duplicate submissions are polled without resending", async () => {
  const signed = envelope();
  let sends = 0,
    reads = 0;
  const hash = Buffer.from(signed.hash()).toString("hex");
  const result = await submit(
    signed,
    {
      async sendTransaction(candidate) {
        assert.equal(candidate, signed);
        sends++;
        return { status: sends === 1 ? "TRY_AGAIN_LATER" : "DUPLICATE", hash };
      },
      async getTransaction(id) {
        assert.equal(id, hash);
        if (++reads === 1) throw Error("temporarily offline");
        return {
          status:
            reads === 2
              ? rpc.Api.GetTransactionStatus.NOT_FOUND
              : rpc.Api.GetTransactionStatus.SUCCESS,
        };
      },
    },
    noWait,
  );
  assert.equal(result, hash);
  assert.equal(sends, 2);
  assert.equal(reads, 3);
});

test("a lost response preserves the transaction hash and sends only once", async () => {
  const signed = envelope();
  let sends = 0;
  await assert.rejects(
    submit(
      signed,
      {
        async sendTransaction() {
          sends++;
          throw Error("lost reply");
        },
        async getTransaction() {
          return assert.fail("no submission response");
        },
      },
      noWait,
    ),
    new RegExp(Buffer.from(signed.hash()).toString("hex")),
  );
  assert.equal(sends, 1);
});

test("confirmation retries are bounded and a failed transaction is final", async () => {
  for (const mode of ["offline", "failed", "waiting"]) {
    let polls = 0;
    await assert.rejects(
      submit(
        envelope(),
        {
          sendTransaction: async () => ({ status: "PENDING", hash: "example" }),
          async getTransaction() {
            polls++;
            if (mode === "offline") throw Error("offline");
            return {
              status:
                mode === "failed"
                  ? rpc.Api.GetTransactionStatus.FAILED
                  : rpc.Api.GetTransactionStatus.NOT_FOUND,
            };
          },
        },
        noWait,
      ),
      mode === "failed"
        ? /Transaction failed example/
        : /Confirmation pending.*example/,
    );
    assert.equal(polls, mode === "failed" ? 1 : mode === "offline" ? 3 : 50);
  }
});

function request(method = "sample", args: unknown[] = [expiry], ip?: string) {
  return new Request("http://localhost/api/relay", {
    method: "POST",
    headers: ip ? { "test-ip": ip } : {},
    body: JSON.stringify({ method, args }),
  });
}
const proof = (circuit: keyof typeof SIGNAL_COUNTS, patch = {}) => ({
  p: "0".repeat(512),
  s: Object.assign(
    Array.from({ length: SIGNAL_COUNTS[circuit] }, (_, i) => String(i + 1)),
    patch,
  ),
});

test("each sponsor sends one transaction at a time, even after a failure", async () => {
  const pool = createPool(["a", "b"]);
  const events: string[] = [];
  const job = (name: string, turns: number, fail = false) =>
    pool(async (sponsor) => {
      events.push(`${sponsor} starts ${name}`);
      for (let i = 0; i < turns; i++)
        await new Promise((resolve) => setImmediate(resolve));
      events.push(`${sponsor} ends ${name}`);
      if (fail) throw Error("unconfirmed");
      return name;
    });
  const results = await Promise.allSettled([
    job("1", 9),
    job("2", 1, true),
    job("3", 1),
    job("4", 1),
  ]);
  assert.deepEqual(
    results.map((result) => result.status),
    ["fulfilled", "rejected", "fulfilled", "fulfilled"],
  );
  // The second sponsor does not wait for the first one's slow transaction.
  for (const sponsor of ["a", "b"]) {
    const own = events.filter((event) => event.startsWith(sponsor));
    own.forEach((event, i) =>
      assert(event.includes(i % 2 ? "ends" : "starts"), own.join()),
    );
    assert.equal(own.length, 4);
  }
  assert(events.indexOf("b ends 2") < events.indexOf("a ends 1"));
});

test("only a confirmed opening schedules a public expiry", async () => {
  const scheduled: number[] = [];
  let result = async () => "ok";
  const relay = createRelay(
    () => expiry - 300,
    async (time) => {
      scheduled.push(time);
    },
    () => result(),
  );
  const funding = (side: string, end = expiry) =>
    proof("fund", { 4: String(end), 5: String(expiry - 60), 6: side });
  const open = (seller = funding("1")) =>
    relay(request("open", [funding("0"), seller]));
  result = async () => {
    throw Error("failed");
  };
  assert.equal((await open()).status, 409);
  assert.deepEqual(scheduled, []);
  result = async () => "ok";
  assert.equal((await open()).status, 200);
  assert.deepEqual(scheduled, [expiry]);
  assert.equal((await open(funding("1", expiry + 300))).status, 409);
});

test("the relay sponsors only the venue's own well-formed operations", async () => {
  const sent: string[] = [];
  const relay = createRelay(
    () => expiry,
    noWait,
    async (operation) => {
      const transaction = tx(
        new Account(Keypair.random().publicKey(), "0"),
        operation,
      );
      sent.push(decodeCall(transaction.toXDR()).method);
      return "ok";
    },
  );
  const to = Keypair.random().publicKey();
  const accepted: [string, unknown[]][] = [
    ["close", [proof("close"), proof("close")]],
    ["transfer", [proof("transfer"), proof("spend")]],
    ["settle", [proof("settle")]],
    ["spend", [to, proof("spend")]],
    ["sample", [expiry]],
  ];
  for (const [method, args] of accepted)
    assert.equal((await relay(request(method, args))).status, 200, method);
  assert.deepEqual(
    sent,
    accepted.map(([method]) => method),
  );
  for (const [method, args] of [
    ["deposit", [to, "1", "2", "3"]],
    ["__constructor", []],
    ["close", [proof("close"), proof("settle")]],
    ["close", [proof("close")]],
    ["transfer", [proof("spend"), proof("transfer")]],
    ["spend", [to, proof("spend"), "extra"]],
    ["spend", ["not an address", proof("spend")]],
    ["settle", [proof("fund")]],
    ["sample", [expiry + 300]],
    ["sample", [expiry - 1]],
    ["sample", [expiry - 86_400]],
  ] as [string, unknown[]][])
    assert.equal((await relay(request(method, args))).status, 409, method);
  assert.equal(sent.length, accepted.length);
});

test("one visitor cannot use up the relay for everyone", async (t) => {
  process.env.CLIENT_IP_HEADER = "test-ip";
  t.after(() => delete process.env.CLIENT_IP_HEADER);
  let time = expiry;
  const relay = createRelay(
    () => time,
    noWait,
    async () => "ok",
  );
  const from = async (ip?: string) =>
    (await relay(request("sample", [expiry], ip))).status;
  for (let i = 0; i < 20; i++) assert.equal(await from("1.1.1.1"), 200);
  assert.equal(await from("1.1.1.1"), 429);
  assert.equal(await from("2.2.2.2"), 200);
  // The dealers and the keeper send no address and share the total.
  for (let i = 0; i < 69; i++) assert.equal(await from(), 200);
  assert.equal(await from(), 429);
  time += 60;
  assert.equal(await from("1.1.1.1"), 200);
});

test("the relay explains a contract refusal and hides other failures", async () => {
  let failure: Error = new ContractError(8);
  const relay = createRelay(
    () => expiry,
    noWait,
    () => Promise.reject(failure),
  );
  const fail = async (error: Error) => {
    failure = error;
    const response = await relay(request());
    assert.equal(response.status, 409);
    return JSON.stringify(await response.json());
  };
  assert.match(await fail(new ContractError(8)), /has not expired/);
  const hidden = await fail(Error("fetch failed for secret.example"));
  assert(!hidden.includes("secret") && hidden.includes("could not confirm"));
});

test("the keeper waits for publication, retries a single missing market, and treats zero as final", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "option-keeper-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await scheduleSnapshot(expiry, directory);
  await scheduleSnapshot(expiry, directory);
  let time = expiry + 44,
    samples = 0;
  const prices = Array<bigint>(MARKET_COUNT).fill(1n);
  prices[15] = PRICE_LIMIT;
  const poll = createKeeper(
    {
      now: () => time,
      prices: async () => prices,
      sample: async (when) => {
        assert.equal(when, expiry);
        if (++samples === 2) prices[15] = 0n;
      },
    },
    directory,
  );
  await poll();
  assert.equal(samples, 0);
  time++;
  await poll();
  time += 599;
  await poll();
  assert.equal(samples, 1);
  assert.deepEqual(await readdir(directory), [String(expiry)]);
  time++;
  await poll();
  assert.equal(samples, 2);
  assert.deepEqual(await readdir(directory), []);
});
