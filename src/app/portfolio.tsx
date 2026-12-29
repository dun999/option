import { Inbox, ExternalLink } from "lucide-react";
import { fmt, outcome, tradeId } from "../protocol";
import deployment from "../deployment.json";
import type { Deal } from "../vault/model";
import { TermsView } from "./terms-view";
import { money } from "./charts";
import { download } from "./download";

function statusLabel({ status, price, terms }: Deal, seconds: number) {
  if (status === 2) return price === "0" ? "Refunded" : "Settled";
  if (status === 0)
    return terms.deadline > seconds ? "Awaiting confirmation" : "Expired offer";
  if (terms.expiry <= seconds) return "Ready to settle";
  return Math.ceil((terms.expiry - seconds) / 60) + "m remaining";
}

export function Portfolio({
  deals,
  time,
  busy,
  newRequest,
  retryOpen,
  finish,
}: {
  deals: Deal[];
  time: number;
  busy: string;
  newRequest: () => void;
  retryOpen: (deal: Deal) => void;
  finish: (deal: Deal) => void;
}) {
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
        <section key={tradeId(deal.terms)} className="box">
          <div className="title">
            <span>{deal.side ? "Seller" : "Buyer"}</span>
            <b className="green">{statusLabel(deal, time / 1000)}</b>
          </div>
          <TermsView terms={deal.terms} />
          {deal.price && (
            <p>
              Exit credit · $
              {money(fmt(outcome(deal.terms, deal.price, deal.side)), 6)}
            </p>
          )}
          <div className="flex gap-3 flex-wrap">
            {deal.hash && (
              <a
                className="secondary"
                target="_blank"
                rel="noreferrer"
                href={"https://stellar.expert/explorer/testnet/tx/" + deal.hash}
              >
                Opening transaction <ExternalLink />
              </a>
            )}
            {deal.status === 0 &&
              deal.retry &&
              deal.terms.deadline > time / 1000 && (
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => retryOpen(deal)}
                >
                  Retry opening
                </button>
              )}
            {deal.status === 1 && deal.terms.expiry <= time / 1000 && (
              <button
                className="secondary"
                disabled={!!busy}
                onClick={() => finish(deal)}
              >
                Settle privately
              </button>
            )}
            <button
              className="secondary"
              onClick={() => {
                if (
                  confirm(
                    "This plaintext receipt reveals the selected trade terms and its on-chain commitment. Export?",
                  )
                )
                  download(
                    JSON.stringify(
                      {
                        id: tradeId(deal.terms),
                        terms: deal.terms,
                        price: deal.price,
                        contract: deployment.id,
                      },
                      null,
                      2,
                    ),
                    "receipt.json",
                  );
              }}
            >
              Disclosure receipt
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
