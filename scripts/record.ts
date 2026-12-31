import { writeFileSync } from "node:fs";
import { compareWithTerms, readOpening } from "../src/evidence";
import { STATUS } from "../src/protocol";
import { demoPath, loadDemo } from "./demo-state";

// Publish one finished demo trade for the landing page: its private terms next
// to what the ledger holds. This discloses the terms of a throwaway trade.
const OUTPUT = "src/recorded-trade.json";

async function run() {
  const kind = process.argv[2] === "put" ? "put" : "call";
  const demo = loadDemo(demoPath(kind));
  const deal = demo?.vaults.buyer.deals[0];
  if (!demo?.hashes.open || deal?.status !== STATUS.settled)
    throw Error(`Finish npm run demo -- ${kind} first.`);
  const { terms } = deal;
  const opening = await readOpening(demo.hashes.open);
  const { committed, exposed } = compareWithTerms(opening, terms);
  if (!committed || exposed.length)
    throw Error("The transaction does not match the saved terms.");
  writeFileSync(OUTPUT, JSON.stringify({ terms, opening }, null, 2) + "\n");
  console.log("Recorded", opening.hash, "in", OUTPUT);
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
