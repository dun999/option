import { useEffect, useState } from "react";
import { Check, ExternalLink, EyeOff, TriangleAlert } from "lucide-react";
import {
  compareWithTerms,
  readOpening,
  type PublicLeg,
  type PublicOpening,
} from "../evidence";
import { fmt, parseTrade, tickers, type Terms } from "../protocol";
import { money } from "./charts";
import { utc } from "./terms-view";

const abbreviate = (value: string) => value.slice(0, 6) + "…" + value.slice(-6);

// A young vault repeats candidates, so count the distinct ones.
const candidates = (leg: PublicLeg) =>
  `1 of ${new Set(leg.candidates).size} possible notes`;

// One trade from two sides: what its traders agreed, and what the submitted
// transaction reveals to everyone else.
export function ChainView({
  terms,
  opening,
}: {
  terms: Terms;
  opening: PublicOpening;
}) {
  const trade = parseTrade(terms);
  const { committed, published, exposed } = compareWithTerms(opening, terms);
  const ticker = tickers[trade.market];
  const hidden = [
    ["Asset", ticker + "/USD"],
    ["Direction", trade.put ? "Put" : "Call"],
    ["Strike", "$" + money(fmt(trade.strike))],
    ["Size", fmt(trade.quantity) + " " + ticker],
    ["Premium", "$" + money(fmt(trade.premium))],
    ["Payout cap", "$" + money(fmt(trade.cap))],
  ];
  const visible = [
    ["Expiry", utc(opening.expiry)],
    ["Opened", utc(opening.closedAt)],
    ["Trade ID", abbreviate(opening.trade)],
    ["Sent by", abbreviate(opening.submitter)],
    ["Buyer paid from", candidates(opening.buyer)],
    ["Seller paid from", candidates(opening.seller)],
    ["Proofs", `2 × ${opening.buyer.proofBytes} bytes`],
  ];
  const verified = committed && !exposed.length;
  return (
    <div className="ledger">
      <table>
        <thead>
          <tr>
            <th scope="col">Term</th>
            <th scope="col">The two traders</th>
            <th scope="col">Everyone else</th>
          </tr>
        </thead>
        <tbody>
          {hidden.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{value}</td>
              <td className="hiddenValue">
                <EyeOff size={14} aria-hidden="true" /> Not published
              </td>
            </tr>
          ))}
          {visible.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td colSpan={2} className="publicValue">
                {value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={verified ? "verdict" : "verdict red"}>
        {verified ? <Check size={16} /> : <TriangleAlert size={16} />}
        <span>
          {verified
            ? `The trade ID commits to exactly these terms. None of the four amounts is among the ${published} numbers in the transaction.`
            : "This transaction does not match these terms."}
        </span>
      </p>
      <a
        className="textlink"
        target="_blank"
        rel="noreferrer"
        href={"https://stellar.expert/explorer/testnet/tx/" + opening.hash}
      >
        Check the transaction <ExternalLink size={14} />
      </a>
    </div>
  );
}

export function LiveChainView({ terms, hash }: { terms: Terms; hash: string }) {
  const [opening, setOpening] = useState<PublicOpening>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    readOpening(hash).then(
      (result) => active && setOpening(result),
      (cause: Error) => active && setError(cause.message),
    );
    return () => {
      active = false;
    };
  }, [hash]);
  if (error) return <p className="red">{error}</p>;
  if (!opening) return <p>Reading the transaction from Testnet…</p>;
  return <ChainView terms={terms} opening={opening} />;
}
