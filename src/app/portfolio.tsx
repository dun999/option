import { useState } from "react";
import { ExternalLink, Eye, Inbox } from "lucide-react";
import type { Data } from "../market-data";
import { contractId, transactionLink } from "../network";
import { fmt, stake, STATUS, tradeId } from "../protocol";
import { positionValue } from "../ticket";
import type { Deal } from "../vault/model";
import { LiveChainView } from "./chain-view";
import { money } from "./charts";
import { download } from "./download";
import { countdown, TermsView } from "./terms-view";

function remaining(seconds: number) {
  if (seconds >= 2 * 86_400) return Math.ceil(seconds / 86_400) + "d remaining";
  if (seconds >= 7200) return Math.ceil(seconds / 3600) + "h remaining";
  if (seconds >= 600) return Math.ceil(seconds / 60) + "m remaining";
  return countdown(Math.ceil(seconds)) + " remaining";
}

function statusLabel({ status, price, terms, until }: Deal, seconds: number) {
  switch (status) {
    case STATUS.settled:
      return price === "0" ? "Refunded" : "Settled";
    case STATUS.closed:
      return "Closed early";
    case STATUS.transferred:
      return "Sold";
    case STATUS.unknown:
      return until > seconds ? "Awaiting confirmation" : "Expired offer";
    case STATUS.open:
      return terms.expiry <= seconds
        ? "Ready to settle"
        : remaining(terms.expiry - seconds);
  }
}

const signed = (value: number, digits: number) =>
  (value < 0 ? "−" : "+") + "$" + money(Math.abs(value), digits);

function result({ terms, side, price, received = "0" }: Deal) {
  if (price === "0")
    return "No price was recorded, so both payments were returned.";
  const net = fmt(received) - fmt(stake(terms, side));
  return `You received $${money(fmt(received), 6)} · Net ${signed(net, 6)}`;
}

function exportReceipt({ terms, price }: Deal) {
  if (
    !confirm(
      "This plaintext receipt reveals the selected trade terms and its on-chain commitment. Export?",
    )
  )
    return;
  const receipt = { id: tradeId(terms), terms, price, contract: contractId };
  download(JSON.stringify(receipt, null, 2), "receipt.json");
}

type Actions = {
  data: Data;
  time: number;
  busy: string;
  retryOpen: (deal: Deal) => void;
  sell: (deal: Deal) => void;
  finish: (deal: Deal) => void;
  openVault: () => void;
};

function Position({
  deal,
  data,
  time,
  busy,
  retryOpen,
  sell,
  finish,
  openVault,
}: Actions & { deal: Deal }) {
  const [inspecting, setInspecting] = useState(false);
  const { status, terms, side, hash, opening, until } = deal;
  const seconds = time / 1000;
  const open = status === STATUS.open;
  const expired = open && terms.expiry <= seconds;
  const worth =
    open && !expired ? positionValue(terms, side, data, time) : undefined;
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
        {worth !== undefined && (
          <p>
            Worth about ${money(worth, 2)} now ·{" "}
            {signed(worth - fmt(stake(terms, side)), 2)}
          </p>
        )}
        {deal.received !== undefined && <p>{result(deal)}</p>}
        {expired && (
          <p>
            Either trader can settle once the oracle publishes. This page
            updates when that happens.
          </p>
        )}
        <div className="rowActions">
          {status === STATUS.unknown && opening && until > seconds && (
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => retryOpen(deal)}
            >
              Retry opening
            </button>
          )}
          {open && !expired && (
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => sell(deal)}
            >
              Leave early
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
          {deal.received !== undefined && (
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
              href={transactionLink(hash)}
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
        <Position
          key={tradeId(deal.terms) + deal.side}
          deal={deal}
          {...actions}
        />
      ))}
    </div>
  );
}
