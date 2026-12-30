import { writeFileSync } from "node:fs";
import { compareWithTerms, readOpening } from "../src/evidence";
import { demoPath, loadDemo, type Product } from "./demo-state";

// Publish one finished demo trade for the landing page: its private terms next
// to what the ledger holds. This discloses the terms of a throwaway trade.
const OUTPUT = "src/recorded-trade.json";

async function run() {
  const kind: Product = process.argv[2] === "put" ? "put" : "call";
  const trade = loadDemo(demoPath(kind), kind);
  if (!("terms" in trade) || !trade.settled || !trade.open)
    throw Error(`Finish npm run demo -- ${kind} first.`);
  const opening = await readOpening(trade.open);
  const { committed, exposed } = compareWithTerms(opening, trade.terms);
  if (!committed || exposed.length)
    throw Error("The transaction does not match the saved terms.");
  const record = { terms: trade.terms, opening };
  writeFileSync(OUTPUT, JSON.stringify(record, null, 2) + "\n");
  console.log("Recorded", trade.open, "in", OUTPUT);
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
