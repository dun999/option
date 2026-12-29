import { chromium } from "playwright";
import { newNote, key, units, random, commitment } from "../src/protocol";
import { strict as assert } from "node:assert";
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const p = await browser.newPage();
    await p.goto(process.env.ORIGIN || "http://127.0.0.1:3147");
    await p.waitForFunction(() => !!window.snarkjs);
    const n = newNote(units(2000)),
      w = {
        t: [
          "0",
          "0",
          units(45000),
          units(0.02),
          units(100),
          units(500),
          key(random()),
          key(random()),
          random(),
        ],
        expiry: 1798000200,
        deadline: 1798000000,
        side: 1,
        ...n,
        ring: Array(4).fill(commitment(n)),
        changeKey: key(random()),
        changeSalt: "3",
      };
    const results = await p.evaluate(async (w) => {
      const zk = window.snarkjs;
      if (!zk) throw Error("Proof library unavailable");
      const v = await (await fetch("/zk/fund.json")).json();
      const times = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        const { proof, publicSignals } = await zk.groth16.fullProve(
          w,
          "/zk/fund.wasm",
          "/zk/fund.zkey",
          undefined,
          undefined,
          { singleThread: true },
        );
        times.push(Math.round(performance.now() - t));
        if (!(await zk.groth16.verify(v, publicSignals, proof)))
          throw Error("Invalid proof");
      }
      return times;
    }, w);
    assert.equal(results.length, 3);
    console.log("Funding proof (ms)", results);
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
