import { useState } from "react";
import { Eye, Inbox, ExternalLink } from "lucide-react";
import { fmt, outcome, parseTrade, tradeId } from "../protocol";
import deployment from "../deployment.json";
import type { Deal } from "../vault/model";
import { LiveChainView } from "./chain-view";
import { countdown, TermsView } from "./terms-view";
import { money } from "./charts";
import { download } from "./download";

function remaining(seconds: number) {
  if (seconds >= 600) return Math.ceil(seconds / 60) + "m remaining";
  return countdown(Math.ceil(seconds)) + " remaining";
}

function statusLabel({ status, price, terms }: Deal, seconds: number) {
  if (status === 2) return price === "0" ? "Refunded" : "Settled";
  if (status === 0)
    return terms.deadline > seconds ? "Awaiting confirmation" : "Expired offer";
  if (terms.expiry <= seconds) return "Ready to settle";
  return remaining(terms.expiry - seconds);
}

// The seller's stake is the part of the cap the premium did not cover.
function result({ terms, side, price }: Deal) {
  const { premium, cap } = parseTrade(terms);
  if (price === "0")
    return "No price was recorded, so both payments were returned.";
  const received = fmt(outcome(terms, price!, side));
  const net = received - fmt(side ? cap : premium);
  return `You received $${money(received, 6)} · Net ${net < 0 ? "−" : "+"}$${money(Math.abs(net), 6)}`;
}

function exportReceipt({ terms, price }: Deal) {
  if (
    !confirm(
      "This plaintext receipt reveals the selected trade terms and its on-chain commitment. Export?",
    )
  )
    return;
  const receipt = {
    id: tradeId(terms),
    terms,
    price,
    contract: deployment.id,
  };
  download(JSON.stringify(receipt, null, 2), "receipt.json");
}

type Actions = {
  time: number;
  busy: string;
  retryOpen: (deal: Deal) => void;
  finish: (deal: Deal) => void;
  openVault: () => void;
};

function Position({
  deal,
  time,
  busy,
  retryOpen,
  finish,
  openVault,
}: Actions & { deal: Deal }) {
  const [inspecting, setInspecting] = useState(false);
  const { status, terms, side, hash, retry } = deal;
  const seconds = time / 1000;
  const expired = status === 1 && terms.expiry <= seconds;
  return (
    <section
      className={inspecting ? "box position inspecting" : "box position"}
    >
      <div>
        <div className="title">
          <span>{side ? "Seller" : "Buyer"}</span>
          <b className="green">{statusLabel(deal, seconds)}</b>
        </div>
        <TermsView terms={terms} />
        {deal.price && <p>{result(deal)}</p>}
        {expired && (
          <p>
            Either trader can settle once the oracle publishes. This page
            updates when that happens.
          </p>
        )}
        <div className="flex gap-3 flex-wrap">
          {status === 0 && retry && terms.deadline > seconds && (
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => retryOpen(deal)}
            >
              Retry opening
            </button>
          )}
          {expired && (
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => finish(deal)}
            >
              Settle privately
            </button>
          )}
          {status === 2 && (
            <button className="secondary" onClick={openVault}>
              Withdraw from vault
            </button>
          )}
          {hash && (
            <button
              className="secondary"
              aria-expanded={inspecting}
              onClick={() => setInspecting(!inspecting)}
            >
              <Eye />
              {inspecting ? "Hide the ledger view" : "What the chain sees"}
            </button>
          )}
          {hash && (
            <a
              className="secondary"
              target="_blank"
              rel="noreferrer"
              href={"https://stellar.expert/explorer/testnet/tx/" + hash}
            >
              Opening transaction <ExternalLink />
            </a>
          )}
          <button className="secondary" onClick={() => exportReceipt(deal)}>
            Disclosure receipt
          </button>
        </div>
      </div>
      {inspecting && hash && <LiveChainView terms={terms} hash={hash} />}
    </section>
  );
}

export function Portfolio({
  deals,
  newRequest,
  ...actions
}: Actions & { deals: Deal[]; newRequest: () => void }) {
  if (!deals.length)
    return (
      <section className="empty">
        <Inbox />
        <h2>No positions yet</h2>
        <button className="primary" onClick={newRequest}>
          Request a quote
        </button>
      </section>
    );
  return (
    <div className="columns">
      {deals.map((deal) => (
        <Position key={tradeId(deal.terms)} deal={deal} {...actions} />
      ))}
    </div>
  );
}
