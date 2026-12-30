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
} from "@stellar/stellar-sdk";
import { addSpareRoom, calls, read, server, submit, tx } from "../src/chain";
import { MARKET_COUNT, PRICE_LIMIT } from "../src/protocol";
import { ContractError } from "../src/contract-errors";
import { createRelay } from "../src/server/relay";
import { createKeeper, scheduleSnapshot } from "../src/server/snapshots";

function envelope() {
  const signer = Keypair.random();
  const transaction = tx(
    new Account(signer.publicKey(), "0"),
    calls.recent().operation,
  );
  transaction.sign(signer);
  return transaction;
}
const noWait = async () => {};
const expiry = 1_800_000_000;

test("a note that lands first cannot exhaust a transaction's writes", () => {
  // Figures from a Testnet deposit that failed when it needed 864 bytes.
  const simulated = new SorobanDataBuilder()
    .setResources(3_836_096, 0, 828)
    .setResourceFee(315_743);
  const { resources, resourceFee } = addSpareRoom(simulated).build();
  const fullListGrowth = 32 * 36;
  assert(resources.writeBytes >= 828 + fullListGrowth);
  assert.equal(resources.instructions, 3_836_096);
  assert(resourceFee > 315_743n);
});

test("RPC decoders distinguish a missing result from a real zero or false", () => {
  assert.equal(calls.note("1", "2").decode(false), false);
  assert.equal(calls.status("1").decode(0), 0);
  assert.throws(() => calls.note("1", "2").decode(undefined));
  assert.throws(() => calls.status("1").decode(3));
  assert.throws(() => calls.batch(expiry).decode([0n]));
  assert.throws(() => calls.batch(expiry).decode(Array(MARKET_COUNT).fill(0)));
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
  const { operation } = calls.recent();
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

function request(method = "sample", args: unknown[] = [expiry]) {
  return new Request("http://localhost/api/relay", {
    method: "POST",
    body: JSON.stringify({ method, args }),
  });
}

test("sponsor submissions run in sequence even after the first fails", async () => {
  const relay = createRelay(() => expiry, noWait);
  const events: string[] = [];
  const first = relay(request(), async () => {
    events.push("start");
    await new Promise((resolve) => setImmediate(resolve));
    events.push("failed");
    throw Error("unconfirmed");
  });
  const second = relay(request(), async () => {
    events.push("next");
    return "ok";
  });
  assert.equal((await first).status, 409);
  assert.deepEqual(await (await second).json(), { hash: "ok" });
  assert.deepEqual(events, ["start", "failed", "next"]);
});

test("only a confirmed opening schedules a public expiry", async () => {
  const scheduled: number[] = [];
  const relay = createRelay(
    () => expiry - 300,
    async (time) => {
      scheduled.push(time);
    },
  );
  const proof = (side: string) => ({
    p: "0".repeat(512),
    s: [
      "1",
      "2",
      "3",
      String(expiry),
      String(expiry - 60),
      side,
      "4",
      "5",
      "6",
      "7",
    ],
  });
  const open = () => request("open", [proof("0"), proof("1")]);
  assert.equal(
    (
      await relay(open(), async () => {
        throw Error("failed");
      })
    ).status,
    409,
  );
  assert.deepEqual(scheduled, []);
  assert.equal((await relay(open(), async () => "ok")).status, 200);
  assert.deepEqual(scheduled, [expiry]);
});

test("the relay rejects invalid times and resets its request limit after a minute", async () => {
  let time = expiry;
  const relay = createRelay(() => time, noWait);
  let sent = 0;
  const send = async () => String(++sent);
  for (const value of [expiry + 300, expiry - 1, expiry - 86400]) {
    assert.equal((await relay(request("sample", [value]), send)).status, 409);
  }
  assert.equal(sent, 0);
  for (let i = 0; i < 27; i++)
    assert.equal((await relay(request(), send)).status, 200);
  assert.equal((await relay(request(), send)).status, 429);
  time += 60;
  assert.equal((await relay(request(), send)).status, 200);
  assert.equal(sent, 28);
});

test("the relay explains a contract refusal and hides other failures", async () => {
  const relay = createRelay(() => expiry, noWait);
  const fail = async (error: Error) => {
    const response = await relay(request(), () => Promise.reject(error));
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
