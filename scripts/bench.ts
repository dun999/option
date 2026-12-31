import { strict as assert } from "node:assert";
import { chromium } from "playwright";
import { commitment, fund, newNote, random, units } from "../src/protocol";
import { NoteTree } from "../src/tree";

// How long the largest proof takes in a browser on this machine.
async function fundingWitness() {
  const note = newNote(units(2000));
  const tree = new NoteTree();
  tree.add([commitment(note), "0"]);
  const expiry = Math.ceil(Date.now() / 300_000) * 300 + 3600;
  const terms = {
    t: [
      "0",
      "0",
      units(45_000),
      units(0.02),
      units(100),
      units(500),
      random(),
      random(),
      random(),
    ],
    expiry,
    deadline: expiry - 60,
  };
  let captured: unknown;
  await fund(
    async (_, witness) => {
      captured = witness;
      throw Error("Prove it in the browser instead");
    },
    terms,
    1,
    [note],
    tree,
  ).catch(() => {});
  assert(captured);
  return captured as Parameters<typeof JSON.stringify>[0];
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const page = await browser.newPage();
    await page.goto(process.env.ORIGIN || "http://127.0.0.1:3147");
    await page.waitForFunction(() => !!window.snarkjs);
    const results = await page.evaluate(
      async (witness) => {
        const zk = window.snarkjs;
        if (!zk) throw Error("Proof library unavailable");
        const key = await (await fetch("/zk/fund.json")).json();
        const times = [];
        for (let i = 0; i < 3; i++) {
          const start = performance.now();
          const { proof, publicSignals } = await zk.groth16.fullProve(
            witness,
            "/zk/fund.wasm",
            "/zk/fund.zkey",
            undefined,
            undefined,
            { singleThread: true },
          );
          times.push(Math.round(performance.now() - start));
          if (!(await zk.groth16.verify(key, publicSignals, proof)))
            throw Error("Invalid proof");
        }
        return times;
      },
      await fundingWitness(),
    );
    console.log("Funding proof (ms)", results);
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
