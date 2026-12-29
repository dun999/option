import { strict as assert } from "node:assert";
import { groth16 } from "snarkjs";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import {
  tradeId,
  units,
  fmt,
  random,
  outcome,
  newNote,
  settle,
  key,
  fund,
  commitment,
  pack,
  payoutSalt,
  exit,
  type Prove,
  type Terms,
} from "../src/protocol";
import { request, offer, unpack, backup, restore } from "../src/privacy";
import { create } from "../src/vault/wallet";
import { expiration, responseTicket, ticketValues } from "../src/ticket";
async function test() {
  const vkey = (name: string) =>
    JSON.parse(readFileSync("public/zk/" + name + ".json", "utf8"));
  let elapsed = 0;
  const prove: Prove = async (name, w) => {
    const before = Date.now();
    const { proof, publicSignals } = await groth16.fullProve(
      w,
      "public/zk/" + name + ".wasm",
      "public/zk/" + name + ".zkey",
      undefined,
      undefined,
      { singleThread: true },
    );
    elapsed += Date.now() - before;
    assert(await groth16.verify(vkey(name), publicSignals, proof));
    const altered = [...publicSignals];
    altered[altered.length - 1] = String(BigInt(altered.at(-1)!) + 1n);
    assert(!(await groth16.verify(vkey(name), altered, proof)));
    return pack({ proof, publicSignals });
  };
  const k = [random(), random()];
  const terms: Terms = {
    t: [
      "0",
      "0",
      units(100000),
      units(0.01),
      units(100),
      units(500),
      ...k.map(key),
      random(),
    ],
    expiry: Math.ceil((Date.now() / 1000 + 5000) / 300) * 300,
    deadline: Math.floor(Date.now() / 1000) + 1000,
  };
  for (const [price, net] of [
    [50000, -100],
    [100000, -100],
    [110000, 0],
    [120000, 100],
    [150000, 400],
    [200000, 400],
  ]) {
    assert.equal(fmt(outcome(terms, units(price), 0)) - 100, net);
  }
  const notes = [newNote(units(1000)), newNote(units(1000))];
  const ring = notes.map(commitment);
  const buyer = await fund(prove, terms, 0, notes[0], ring);
  const seller = await fund(prove, terms, 1, notes[1], ring);
  assert.equal(buyer.proof.s[0], seller.proof.s[0]);
  assert.equal(buyer.change.value, units(900));
  assert.equal(seller.change.value, units(500));
  await assert.rejects(fund(prove, terms, 1, newNote("1"), ring));
  await exit(prove, notes[0], ring, randomBytes(32));
  for (const put of [0, 1]) {
    terms.t[1] = String(put);
    for (const p of [0, 100, 87500, 100000, 123456.789, 10000000]) {
      const prices = Array(25).fill("18446744073709551615");
      prices[0] = units(p);
      const payouts = k.map((secret, side) => ({
        secret,
        value: outcome(terms, prices[0], side),
        salt: payoutSalt(terms),
      }));
      assert.equal(
        BigInt(payouts[0].value) + BigInt(payouts[1].value),
        600000000n,
      );
      assert(BigInt(payouts[0].value) <= 500000000n);
      if (!p)
        assert.deepEqual(
          payouts.map((x) => x.value),
          [units(100), units(500)],
        );
      const result = await settle(prove, terms, prices);
      assert.deepEqual(result.s.slice(0, 3), [
        tradeId(terms),
        ...payouts.map(commitment),
      ]);
    }
  }
  await assert.rejects(
    settle(prove, terms, Array(25).fill("18446744073709551615")),
  );
  for (let i = 0; i < 500; i++) {
    terms.t[1] = String(i % 2);
    // Each direction sees the same 250 prices across the strike and both caps.
    const p = units(Math.floor(i / 2) * 800);
    const [b, s] = [0, 1].map((side) => BigInt(outcome(terms, p, side)));
    assert(
      b >= 0n && b <= 500000000n && s >= 100000000n && b + s === 600000000n,
    );
  }
  const a = await create(random(), true),
    b = await create(random(), true);
  const { code, state } = await request(a.v, terms);
  const invitation = await unpack(b.v, code);
  assert("req" in invitation);
  const req = invitation.req;
  const reply = req.terms;
  // Use a real seller proof for this invitation, not a placeholder.
  const funding = await fund(prove, reply, 1, notes[1], ring);
  const message = await offer(req, { terms: reply, proof: funding.proof });
  await assert.rejects(unpack(b.v, message));
  const raw = await backup({ ...a, v: state });
  assert(!raw.includes(a.v.wallet!));
  await assert.rejects(restore("wrong", raw));
  const recovered = await restore(a.pass, raw);
  const response = await unpack(recovered.v, message);
  assert("offer" in response);
  assert.deepEqual(response.offer.terms, reply);
  await assert.rejects(unpack(state, message.slice(0, -3) + "x"));
  // A seller can cross multiple five-minute boundaries while reviewing a request.
  const before = Date.parse("2026-12-23T14:24:55Z"),
    after = before + 12000;
  const expiry = expiration(0, 1, before);
  const original = responseTicket({ ...terms, expiry }, 100000, before);
  const unchanged = ticketValues(original, 101000, after, true);
  assert.equal(unchanged.expiry, expiry);
  assert.equal(unchanged.quantity, terms.t[3]);
  assert.equal(unchanged.exposure, "1010");
  const resize = ticketValues(
    { ...original, requestedQuantity: undefined, exposure: "2020" },
    101000,
    after,
    true,
  );
  assert.equal(resize.expiry, expiry);
  assert.equal(resize.quantity, units(0.02));
  const extend = ticketValues(
    { ...original, term: 4, requestedExpiry: undefined },
    101000,
    after,
    true,
  );
  assert.equal(extend.expiry, expiration(0, 4, after));
  assert.equal(extend.quantity, terms.t[3]);
  assert.equal(
    ticketValues(original, 101000, after, false).expiry,
    expiration(0, 1, after),
  );
  const fx = expiration(16, 1, Date.parse("2026-12-25T23:00:00Z"));
  assert.equal(new Date(fx * 1000).getUTCDay(), 1);
  console.log(
    "PASS – example, conservation, 16 proofs & altered signals, oracle refund, missing feeds, encrypted exchange and recovery, quote stability, FX weekends.",
    elapsed,
    "ms proving",
  );
}
test()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
