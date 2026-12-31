import { recipientContext } from "../src/chain";
import {
  commitment,
  MARKET_COUNT,
  nf,
  outcome,
  outputCommitment,
  payoutNotes,
  saleContext,
  stake,
  STATUS,
  total,
  tradeId,
  withHolder,
  type Note,
  type Output,
  type Proof,
  type Prove,
  type Side,
  type Terms,
  type TradeStatus,
} from "../src/protocol";
import { NoteTree } from "../src/tree";
import { createLedger } from "../src/vault/ledger";
import type { Relay } from "../src/vault/relay-client";

// The public signals the real circuits would publish, without a proof.
export const fakeProve: Prove = async (name, witness) => {
  const w = witness as unknown as Terms & {
    side: Side;
    secret: string[];
    salt: string[];
    value: string[];
    root: string;
    changeKey: string;
    changeSalt: string;
    amount: string;
    context: string[];
    outKey: string[];
    outSalt: string[];
    outValue: string[];
    prices: string[];
    payout: string;
    until: number;
    newKey: string;
    payment: string;
  };
  const p = "0".repeat(512);
  const spent = () =>
    [0, 1].map((i) => ({
      secret: w.secret[i],
      salt: w.salt[i],
      value: w.value[i],
    }));
  switch (name) {
    case "fund": {
      const inputs = spent();
      const change = outputCommitment({
        owner: w.changeKey,
        salt: w.changeSalt,
        value: String(total(inputs) - BigInt(stake(w, w.side))),
      });
      return {
        p,
        s: [
          tradeId(w),
          ...inputs.map(nf),
          change,
          w.expiry,
          w.deadline,
          w.side,
          w.root,
        ].map(String),
      };
    }
    case "spend":
      return {
        p,
        s: [
          ...spent().map(nf),
          ...[0, 1].map((i) =>
            outputCommitment({
              owner: w.outKey[i],
              salt: w.outSalt[i],
              value: w.outValue[i],
            }),
          ),
          w.root,
          w.amount,
          ...w.context,
        ],
      };
    case "settle":
      return {
        p,
        s: [
          tradeId(w),
          ...payoutNotes(w, outcome(w, w.prices[Number(w.t[0])], 0)),
          String(w.expiry),
          ...w.prices,
        ],
      };
    case "close":
      return {
        p,
        s: [
          tradeId(w),
          ...payoutNotes(w, w.payout),
          String(w.side),
          String(w.until),
        ],
      };
    case "transfer":
      return {
        p,
        s: [
          tradeId(w),
          tradeId(withHolder(w, w.side, w.newKey)),
          w.newKey,
          w.payment,
          String(w.until),
        ],
      };
  }
};

const PENDING = (1n << 64n) - 1n;

// The contract's rules in memory, for tests that need a ledger. `verify` can
// check real proofs. The Rust tests cover the contract itself.
export function createSimulation({
  now,
  verify = async () => true,
}: {
  now: () => number;
  verify?: (circuit: string, proof: Proof) => Promise<boolean>;
}) {
  const leaves: string[] = [];
  const nullifiers: string[] = [];
  const roots = new Set<string>();
  const tree = new NoteTree();
  const trades = new Map<string, TradeStatus>();
  const holders = new Map<string, string>();
  const prices = new Map<number, bigint[]>();
  const paid: { to: string; amount: bigint }[] = [];
  let market = Array<bigint>(MARKET_COUNT).fill(PENDING);
  let transactions = 0;

  function insert(...pair: [string, string]) {
    leaves.push(...pair);
    tree.add(pair);
    roots.add(tree.root);
  }
  function check(condition: boolean, reason: string) {
    if (!condition) throw Error(reason);
  }
  async function verified(circuit: string, ...proofs: Proof[]) {
    for (const proof of proofs)
      check(await verify(circuit, proof), "The proof does not match");
  }
  function nullify(root: string, spent: string[]) {
    check(roots.has(root), "Unknown root");
    check(
      new Set(spent).size === spent.length &&
        spent.every((nullifier) => !nullifiers.includes(nullifier)),
      "Already spent",
    );
    nullifiers.push(...spent);
  }
  const batch = (expiry: number) =>
    prices.get(expiry) ?? Array<bigint>(MARKET_COUNT).fill(PENDING);
  const isOpen = (id: string) =>
    check(trades.get(id) === STATUS.open, "Not open");

  const relay: Relay = async (...command) => {
    switch (command[0]) {
      case "open": {
        const [, buyer, seller] = command;
        const [b, s] = [buyer.s, seller.s];
        check(b[0] === s[0] && b[4] === s[4] && b[5] === s[5], "Mismatch");
        check(b[6] === "0" && s[6] === "1", "Mismatch");
        check(now() < Number(b[5]), "Quote expired");
        check(!trades.has(b[0]), "Trade exists");
        await verified("fund", buyer, seller);
        nullify(b[7], b.slice(1, 3));
        nullify(s[7], s.slice(1, 3));
        insert(b[3], s[3]);
        trades.set(b[0], STATUS.open);
        break;
      }
      case "close": {
        const [, buyer, seller] = command;
        const [b, s] = [buyer.s, seller.s];
        check(
          [0, 1, 2, 4].every((i) => b[i] === s[i]) &&
            b[3] === "0" &&
            s[3] === "1",
          "Mismatch",
        );
        check(now() < Number(b[4]), "Quote expired");
        isOpen(b[0]);
        await verified("close", buyer, seller);
        insert(b[1], b[2]);
        trades.set(b[0], STATUS.closed);
        break;
      }
      case "transfer": {
        const [, handover, payment] = command;
        const [id, next, holder, note, until] = handover.s;
        check(now() < Number(until), "Quote expired");
        isOpen(id);
        check(!trades.has(next), "Trade exists");
        const sale = await saleContext(next, Number(until));
        check(
          payment.s[2] === note &&
            payment.s[5] === "0" &&
            payment.s[6] === sale[0] &&
            payment.s[7] === sale[1],
          "Mismatch",
        );
        await verified("transfer", handover);
        await verified("spend", payment);
        nullify(payment.s[4], payment.s.slice(0, 2));
        insert(payment.s[2], payment.s[3]);
        trades.set(id, STATUS.transferred).set(next, STATUS.open);
        holders.set(id, holder);
        break;
      }
      case "spend": {
        const [, to, { s }] = command;
        const expected = await recipientContext(to);
        check(s[6] === expected[0] && s[7] === expected[1], "Wrong recipient");
        await verified("spend", command[2]);
        nullify(s[4], s.slice(0, 2));
        insert(s[2], s[3]);
        if (s[5] !== "0") paid.push({ to, amount: BigInt(s[5]) });
        break;
      }
      case "sample":
        check(now() >= command[1], "Not expired");
        if (!prices.has(command[1])) prices.set(command[1], [...market]);
        break;
      case "settle": {
        const { p, s } = command[1];
        check(s.length === 4, "Invalid signals");
        isOpen(s[0]);
        check(now() >= Number(s[3]), "Not expired");
        const signals = [...s, ...batch(Number(s[3])).map(String)];
        await verified("settle", { p, s: signals });
        insert(s[1], s[2]);
        trades.set(s[0], STATUS.settled);
        break;
      }
    }
    return String(++transactions).padStart(64, "0");
  };

  const source = {
    status: async (id: string) => trades.get(id) ?? STATUS.unknown,
    holder: async (id: string) => holders.get(id) ?? "0",
    prices: async (expiry: number) => batch(expiry),
    download: async (known: { Leaves: number; Nullifiers: number }) => ({
      Leaves: leaves.slice(known.Leaves),
      Nullifiers: nullifiers.slice(known.Nullifiers),
      root: tree.root,
    }),
  };
  return {
    relay,
    source,
    ledger: () => createLedger(source),
    paid,
    trades,
    prices,
    deposit: (note: Note) => insert(commitment(note), "0"),
    receive: (note: Output) => insert(outputCommitment(note), "0"),
    // What the oracle will report for one market from now on.
    setPrice(index: number, price: string) {
      market = market.map((value, i) => (i === index ? BigInt(price) : value));
    },
  };
}
export type Simulation = ReturnType<typeof createSimulation>;
