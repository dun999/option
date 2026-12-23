import { Keypair } from "@stellar/stellar-sdk";
import { groth16 } from "snarkjs";
import { read as readOnce, calls as c, send, prepare } from "../src/chain";
import {
  payoutSalt,
  newNote,
  commitment,
  nf,
  pack,
  exit,
  settle,
  tradeId,
  outcome,
  fund,
  random,
  key,
  now,
  units,
  fmt,
  type Prove,
} from "../src/protocol";
import fs from "node:fs";
import assert from "node:assert/strict";
if (!fs.existsSync(".env.local")) {
  console.error(
    "Run npm run accounts first to create disposable Testnet keys.",
  );
  process.exit(1);
}
process.loadEnvFile(".env.local");
const [buyer, seller, sponsor] = ["BUYER", "SELLER", "SPONSOR"].map((x) =>
  Keypair.fromSecret(process.env[x + "_SECRET"]!),
);
const prove: Prove = async (name, w) => {
  const start = Date.now();
  const result = await groth16.fullProve(
    w,
    "public/zk/" + name + ".wasm",
    "public/zk/" + name + ".zkey",
    undefined,
    undefined,
    { singleThread: true },
  );
  console.log(name, Date.now() - start, "ms");
  return pack(result);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The SDK also reports a failed account lookup as "Account not found".
const networkFailure =
  /fetch failed|ECONNRESET|ETIMEDOUT|timeout|^Account not found:/i;
// Retry only read-only RPC requests. A failed send needs an on-chain status check.
async function retryRead<T>(rpc: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpc();
    } catch (error) {
      if (
        attempt >= 2 ||
        !(error instanceof Error) ||
        !networkFailure.test(error.message)
      )
        throw error;
      console.warn(
        "Testnet RPC read interrupted. Retrying",
        attempt + 1,
        "of 2.",
      );
      await wait(500 * 2 ** attempt);
    }
  }
}
const read = (op: Parameters<typeof readOnce>[0]) =>
  retryRead(() => readOnce(op));
const simulate = (op: Parameters<typeof prepare>[1]) =>
  retryRead(() => prepare(sponsor.publicKey(), op));
const exec = async (label: string, k: Keypair, op: any) => {
  const hash = await send(k, op, true);
  console.log(label, hash);
  return hash;
};
async function run() {
  const kind = process.argv[2] || "call";
  assert(
    ["call", "put"].includes(kind),
    "Run npm run demo -- call or npm run demo -- put",
  );
  fs.mkdirSync("build", { recursive: true });
  const path = "build/demo-" + kind + ".json";
  console.log(
    "Stellar Testnet · BTC",
    kind,
    fs.existsSync(path) ? "· resuming saved demo" : "· new demo",
  );
  const d = fs.existsSync(path)
    ? JSON.parse(fs.readFileSync(path, "utf8"))
    : {
        notes: [newNote(units(2000)), newNote(units(2000))],
        keys: [random(), random()],
      };
  function save() {
    fs.writeFileSync(path, JSON.stringify(d), { mode: 0o600 });
  }
  save();
  const accounts = [buyer, seller];
  if (d.terms && !d.open && (await read(c.status(tradeId(d.terms)))))
    d.open = "confirmed";
  if (!d.open) {
    for (const [i, k] of accounts.entries()) {
      const addr = k.publicKey(),
        n = d.notes[i];
      if (Number(await read(c.balance(addr))) < Number(n.value))
        await exec("Faucet", k, c.faucet(addr));
      if (!(await read(c.note(commitment(n), nf(n)))))
        await exec("Deposit", k, c.deposit(addr, n));
      assert(await read(c.note(commitment(n), nf(n))));
    }
    const recent = (await read(c.recent())).map(String);
    const expiry = Math.ceil((now() + 80) / 300) * 300;
    d.terms = {
      expiry,
      deadline: expiry - 5,
      t: [
        "0",
        kind === "put" ? "1" : "0",
        units(kind === "put" ? 52000 : 40000),
        units(0.025),
        units(100),
        units(500),
        ...d.keys.map(key),
        random(),
      ],
    };
    console.log("Expiry", new Date(expiry * 1000));
    const [b, s] = await Promise.all(
      d.notes.map((n: any, i: number) => fund(prove, d.terms, i, n, recent)),
    );
    d.change = [b.change, s.change];
    d.openArgs = [b.proof, s.proof];
    save();
    const bad = structuredClone(b.proof);
    bad.s[2] = "10";
    await assert.rejects(simulate(c.open(bad, s.proof)), /Simulation failed/);
    d.open = await exec("Open", sponsor, c.open(b.proof, s.proof));
    save();
  }
  const { terms } = d,
    id = tradeId(terms);
  await assert.rejects(
    simulate(c.open(d.openArgs[0], d.openArgs[1])),
    /Simulation failed/,
  );
  console.log("Replay rejected");
  if (now() < terms.expiry) {
    const bad = {
      p: "0".repeat(512),
      s: [id, "1", "2", String(terms.expiry), String(terms.deadline)],
    };
    await assert.rejects(simulate(c.settle(bad)), /Simulation failed/);
    console.log("Early settlement rejected.");
    const checkAt = terms.expiry + (kind === "put" ? 105 : 45);
    console.log(
      "Waiting for Reflector. First check at",
      new Date(checkAt * 1000).toISOString(),
    );
    await wait(1000 * (checkAt - now()));
  }
  if ((await read(c.status(id))) === 2) {
    d.settled ||= "confirmed";
    const prices = (await read(c.batch(terms.expiry))).map(String);
    d.outputs = d.keys.map((secret: string, i: number) => ({
      secret,
      value: outcome(terms, prices[0], i),
      salt: payoutSalt(terms),
    }));
  }
  if (!d.settled) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const prices = (await read(c.batch(terms.expiry))).map(String);
      if (BigInt(prices[0]) < 1n << 60n) {
        console.log(
          prices[0] === "0"
            ? "Missing price, refunding"
            : "BTC at expiry · $" + fmt(prices[0]),
        );
        const proof = await settle(prove, terms, prices);
        d.outputs = d.keys.map((secret: string, i: number) => ({
          secret,
          value: outcome(terms, prices[0], i),
          salt: payoutSalt(terms),
        }));
        assert.deepEqual(proof.s.slice(1, 3), d.outputs.map(commitment));
        d.settled = await exec(
          kind === "put" ? "Settle (seller)" : "Settle (buyer)",
          kind === "put" ? seller : buyer,
          c.settle(proof),
        );
        save();
        await assert.rejects(simulate(c.settle(proof)), /Simulation failed/);
        break;
      }
      if (!attempt || attempt % 6 === 0)
        await exec("Oracle snapshot", sponsor, c.sample(terms.expiry, 0, 25));
      await wait(12000);
    }
  }
  assert.equal(
    await read(c.status(id)),
    2,
    "Settlement pending. Rerun the same demo to resume.",
  );
  const total = BigInt(d.outputs[0].value) + BigInt(d.outputs[1].value);
  assert.equal(total, BigInt(terms.t[4]) + BigInt(terms.t[5]));
  assert(BigInt(d.outputs[0].value) <= BigInt(terms.t[5]));
  const recent = (await read(c.recent())).map(String);
  for (let i of [0, 1]) {
    const n = d.outputs[i],
      k = accounts[i];
    console.log(
      i === 0 ? "Buyer payout" : "Seller payout",
      fmt(n.value),
      "test USD",
    );
    if (n.value !== "0" && (await read(c.note(commitment(n), nf(n))))) {
      const proof = await exit(prove, n, recent, k.rawPublicKey());
      await assert.rejects(
        simulate(c.withdraw(accounts[1 - i].publicKey(), proof)),
        /Simulation failed/,
      );
      await exec("Withdraw", sponsor, c.withdraw(k.publicKey(), proof));
      assert.equal(await read(c.note(commitment(n), nf(n))), false);
      await assert.rejects(
        simulate(c.withdraw(k.publicKey(), proof)),
        /Simulation failed/,
      );
    }
  }
  console.log("PASS ·", kind, "settled ·", fmt(total), "test USD distributed");
  if ([d.open, d.settled].every((hash) => /^[0-9a-f]{64}$/.test(hash)))
    console.log("npm run inspect --", d.open, d.settled);
}
run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e.message);
    if (
      networkFailure.test(e.message) ||
      /confirmation pending/i.test(e.message)
    )
      console.error(
        "Check Testnet connectivity and funding with npm run accounts, then rerun this command in the same folder to resume.",
      );
    process.exit(1);
  });
