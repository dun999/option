"use client";
import { Prism } from "./glass";
import {
  Minus,
  Plus,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  ChevronDown,
  ArrowDownWideNarrow,
  ShieldCheck,
  LockKeyhole,
  Activity,
  TrendingUp,
  TrendingDown,
} from "lucide-react";
import { useState } from "react";
import { Price, Payoff, money } from "./charts";
import type { Data } from "../markets";
import { tickers, fmt, units, type Terms } from "../protocol";
const names =
  "Bitcoin Ethereum Stellar Solana XRP_Ledger Cardano Avalanche Polkadot Chainlink Cosmos Uniswap Dai USD_Coin Tether Euro_Coin Polygon Euro British_Pound Swiss_Franc Canadian_Dollar Mexican_Peso Argentine_Peso Brazilian_Real Thai_Baht Gold".split(
    " ",
  );
// One sprite for every market keeps the selected asset out of network requests.
export function Coin({ i }: { i: number }) {
  return (
    <svg className="coin" width="32" height="32" aria-hidden="true">
      <use href={"#option-" + tickers[i]} />
    </svg>
  );
}
export function allowed(data: Data, i: number, now: number) {
  const a = data.series[tickers[i]];
  return !!(
    a &&
    a.length > 2 &&
    a.at(-1)![0] > now - 900000 &&
    a.at(-2)![0] > now - 1800000
  );
}
export function expiration(index: number, term: number, time: number) {
  const d = new Date(Math.ceil((time / 1000 + term * 3600) / 300) * 300000);
  if (index >= 16) {
    while (
      [0, 6].includes(d.getUTCDay()) ||
      d.getUTCHours() >= 21 ||
      d.getUTCHours() < 1
    )
      d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0);
  }
  return d.getTime() / 1000;
}
export function Discover({
  data,
  time,
  fresh,
  select,
  preview,
}: {
  data: Data;
  time: number;
  fresh: boolean;
  select: (i: number) => void;
  preview?: { launch: () => void; choose: (i: number) => void };
}) {
  const [filter, F] = useState("All"),
    [q, Q] = useState("");
  const [sort, S] = useState("Featured");
  const rows = tickers
    .map((sym, i) => {
      const series = data.series[sym] || [],
        t = series.at(-1)?.[0] || 0;
      const a = series.filter((v) => v[0] >= t - 86400000).map((v) => v[1]);
      const last = a.at(-1) || 0,
        lo = Math.min(...a),
        hi = Math.max(...a);
      const ready = fresh && allowed(data, i, time);
      const name = names[i].replaceAll("_", " ");
      return {
        sym,
        name,
        i,
        last,
        lo,
        hi,
        ready,
        a,
        change: last ? (last / a[0] - 1) * 100 : 0,
        category: i < 16 ? "Crypto" : i < 24 ? "Forex" : "Commodities",
      };
    })
    .filter(
      (m) =>
        (filter === "All" || filter === m.category) &&
        (m.sym + "/USD " + m.name)
          .toLowerCase()
          .includes(q.toLowerCase().trim()),
    );
  if (sort !== "Featured")
    rows.sort(
      (a, b) =>
        +b.ready - +a.ready ||
        (sort === "Top gainers"
          ? b.change - a.change
          : sort === "Top losers"
            ? a.change - b.change
            : sort === "Price"
              ? b.last - a.last
              : a.sym.localeCompare(b.sym)),
    );
  const update = data.series.BTC?.at(-1)?.[0];
  const live = fresh && allowed(data, 0, time);
  return (
    <div className={preview ? "directory preview" : "screen directory"}>
      {preview ? (
        <div className="previewHeading">
          <div>
            <h2>Options markets</h2>
            <p className="feed">
              {tickers.length} listed ·{" "}
              {live ? (
                <>
                  Reflector prices in USD{" "}
                  <span className="freshStamp">
                    Updated {new Date(update!).toISOString().slice(11, 16)} UTC
                  </span>
                </>
              ) : (
                "Historical prices · Waiting for a fresh feed"
              )}
            </p>
          </div>
          <button className="secondary" onClick={preview.launch}>
            All markets
          </button>
        </div>
      ) : (
        <div className="marketMast prism">
          <Prism />
          <h1>Markets</h1>
          <p className="feed">
            <em className={live ? "live" : ""} />
            {tickers.length} listed ·{" "}
            {live
              ? "Reflector · " +
                new Date(update!).toISOString().slice(11, 16) +
                " UTC"
              : "Historical prices · Waiting for a fresh feed"}
          </p>
        </div>
      )}
      <div className="directoryBar">
        <label className="search">
          <Search size={17} />
          <input
            type="search"
            aria-label="Search markets"
            placeholder={`Search ${tickers.length} markets`}
            value={q}
            onChange={(e) => Q(e.target.value)}
          />
        </label>
        {!preview && (
          <div className="marketControls">
            <div className="period filters">
              {["All", "Crypto", "Forex", "Commodities"].map((s) => (
                <button
                  key={s}
                  className={s === filter ? "active" : ""}
                  aria-pressed={s === filter}
                  onClick={() => F(s)}
                >
                  {s}
                </button>
              ))}
            </div>
            <label className="sort">
              <ArrowDownWideNarrow size={17} />
              <span>{sort}</span>
              <ChevronDown size={14} />
              <select
                aria-label="Sort markets"
                value={sort}
                onChange={(e) => S(e.target.value)}
              >
                {["Featured", "Top gainers", "Top losers", "Price", "A–Z"].map(
                  (k) => (
                    <option key={k}>{k}</option>
                  ),
                )}
              </select>
            </label>
          </div>
        )}
      </div>
      <div className="marketTable">
        <div className="listing labels">
          <span>Market</span>
          <span>Price</span>
          <span>24h change</span>
          <span>24h range</span>
          <span>Last 24h</span>
          <span>{preview ? "Payoff" : "Options"}</span>
        </div>
        {rows.length === 0 && (
          <div className="empty">
            <h2>No matching markets</h2>
            <button
              className="textlink"
              onClick={() => {
                Q("");
                F("All");
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        {(preview && !q.trim() ? rows.slice(0, 6) : rows).map(
          ({ sym, name, i, a, last, lo, hi, change, ready }) => {
            const color = !ready
              ? "var(--muted)"
              : change < 0
                ? "var(--red)"
                : "var(--green)";
            const chart = a.filter((_, j) => j % 3 === 0 || j === a.length - 1);
            const delta = ready
              ? (change >= 0 ? "+" : "") + change.toFixed(2) + "%"
              : "Paused";
            return (
              <div key={sym}>
                <button
                  className="listing"
                  disabled={!last}
                  aria-label={
                    preview && last ? "Preview " + sym + "/USD" : undefined
                  }
                  onClick={() => (preview ? preview.choose(i) : select(i))}
                >
                  <span className="assetName">
                    <Coin i={i} />
                    <span>
                      {sym}
                      <span>/USD</span>
                      <small>{name}</small>
                    </span>
                  </span>
                  <span className="last">
                    {last ? "$" + money(last) : "—"}
                    <small style={{ color }}>{delta}</small>
                  </span>
                  <span style={{ color }}>{delta}</span>
                  <span className="range">
                    <span>{last ? "$" + money(lo) : "—"}</span>
                    <span className="meter" aria-hidden="true">
                      {last > 0 && hi > lo && (
                        <i
                          style={{
                            left: (100 * (last - lo)) / (hi - lo) + "%",
                          }}
                        />
                      )}
                    </span>
                    <span>{last ? "$" + money(hi) : "—"}</span>
                  </span>
                  <svg viewBox="0 0 113 34" className="trend" style={{ color }}>
                    {chart.length > 1 && (
                      <>
                        <polyline
                          id={"spark-" + sym}
                          pathLength="1"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                          points={chart
                            .map(
                              (p, j) =>
                                1 +
                                (j * 111) / (chart.length - 1) +
                                "," +
                                (31 - (28 * (p - lo)) / (hi - lo || 1)),
                            )
                            .join(" ")}
                        />
                        <use className="trace" href={"#spark-" + sym} />
                      </>
                    )}
                  </svg>
                  <span className="go">
                    <span>
                      {!last
                        ? "No feed"
                        : preview
                          ? "Preview"
                          : ready
                            ? "Trade"
                            : "View"}
                    </span>
                    {last > 0 && <ArrowUpRight size={16} />}
                  </span>
                </button>
                {!preview &&
                  i === 2 &&
                  data.amm &&
                  last > 0 &&
                  data.amm.time > time - 3600000 && (
                    <details className="amm">
                      <summary>
                        Stellar AMM <b>{money(data.amm.price)} USDC</b> per XLM{" "}
                        <ChevronDown size={14} />
                      </summary>
                      <p>
                        {((data.amm.price / last - 1) * 100).toFixed(2)}% vs USD
                        feed · ~${money(data.amm.liquidity, 0)} liquidity · For
                        comparison only. Reflector sets the settlement price.
                      </p>
                    </details>
                  )}
              </div>
            );
          },
        )}
      </div>
      {preview && !q.trim() && rows.length > 6 && (
        <button className="moreMarkets" onClick={preview.launch}>
          View all {tickers.length} markets <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  );
}
export type Ticket = {
  i: number;
  put: boolean;
  term: number;
  strike: string;
  exposure: string;
  premium: string;
  cap: string;
  requestedExpiry?: number;
  requestedQuantity?: string;
};

// A response starts with the exact quantity and timestamp in the invitation.
// Editing one field must not reprice the other when the oracle ticks.
export function responseTicket(
  { t, expiry }: Terms,
  spot: number,
  time: number,
): Ticket {
  const i = Number(t[0]);
  const term = [1, 4, 24, 168, 720].sort(
    (a, b) =>
      Math.abs(expiration(i, a, time) - expiry) -
      Math.abs(expiration(i, b, time) - expiry),
  )[0];
  return {
    i,
    term,
    put: t[1] === "1",
    strike: String(fmt(t[2])),
    premium: String(fmt(t[4])),
    cap: String(fmt(t[5])),
    exposure: String(+(spot * fmt(t[3])).toFixed(6)),
    requestedExpiry: expiry,
    requestedQuantity: t[3],
  };
}
export function ticketValues(
  ticket: Ticket,
  spot: number,
  time: number,
  respond: boolean,
) {
  const requested = respond ? ticket.requestedQuantity : undefined;
  const exposure = requested
    ? String(+(spot * fmt(requested)).toFixed(6))
    : ticket.exposure;
  const quantity =
    requested ??
    (spot > 0 && Number.isFinite(+exposure) ? units(+exposure / spot) : "0");
  const expiry =
    (respond ? ticket.requestedExpiry : undefined) ??
    expiration(ticket.i, ticket.term, time);
  return { exposure, quantity, expiry };
}
export function Trade({
  data,
  ticket,
  update,
  time,
  pick,
  action,
  respond,
  busy,
  fresh,
}: {
  data: Data;
  ticket: Ticket;
  update: (v: Partial<Ticket>) => void;
  time: number;
  pick: () => void;
  action: () => void;
  respond: boolean;
  busy: string;
  fresh: boolean | undefined;
}) {
  const { i, put, term, strike, premium, cap } = ticket;
  const [period, P] = useState(24);
  const pts = data.series[tickers[i]] || [],
    prices = pts.slice(-period * 12 - 1).map((x) => x[1]);
  const spot = prices.at(-1) || 0,
    change = (spot / prices[0] - 1) * 100;
  const { quantity, expiry, exposure } = ticketValues(
    ticket,
    spot,
    time,
    respond,
  );
  const qty = fmt(quantity);
  const live = fresh && allowed(data, i, time),
    inc = 10 ** (Math.floor(Math.log10(spot)) - 2);
  const changeStrike = (n: number) =>
    update({ strike: String(+(+strike + inc * n).toFixed(6)) });
  const valid =
    [strike, exposure, premium, cap].every(
      (x) => Number(x) >= 0.000001 && Number(x) < 1e9,
    ) &&
    +cap > +premium &&
    qty > 0 &&
    qty < 1e9 &&
    (!put || +cap <= +strike * qty + 0.000001);
  const be = +strike + ((put ? -1 : 1) * +premium) / qty;
  function actionLabel() {
    if (busy) return busy;
    if (fresh === undefined) return "Checking price feed";
    if (!fresh) return "Live prices unavailable";
    if (!live) return "Market paused";
    if (!valid) return "Check trade terms";
    return respond ? "Send private offer" : "Request private quote";
  }
  function field(k: "premium" | "cap" | "strike" | "exposure", label: string) {
    return (
      <div className="field">
        <label htmlFor={k}>
          {label}
          {k === "strike" && (
            <button
              onClick={() => update({ strike: String(spot) })}
              className="textlink"
            >
              Set to spot
            </button>
          )}
        </label>
        <div className="inputBox">
          {k === "strike" && (
            <button
              className="step"
              onClick={() => changeStrike(-1)}
              aria-label="Reduce strike"
            >
              <Minus />
            </button>
          )}
          <span>$</span>
          <input
            id={k}
            inputMode="decimal"
            value={k === "exposure" ? exposure : ticket[k]}
            onChange={(e) => {
              if (/^\d{0,10}(\.\d{0,6})?$/.test(e.target.value))
                update(
                  k === "exposure"
                    ? { exposure: e.target.value, requestedQuantity: undefined }
                    : { [k]: e.target.value },
                );
            }}
          />
          {k === "strike" ? (
            <button
              className="step"
              onClick={() => changeStrike(1)}
              aria-label="Increase strike"
            >
              <Plus />
            </button>
          ) : k === "exposure" ? (
            <b title="Exposure divided by premium. Not a guaranteed return.">
              {+premium > 0 ? +(+exposure / +premium).toFixed(2) : 0}×
            </b>
          ) : (
            <small>USD</small>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="workspace">
      <div className="leftcol">
        <section className="marketPanel">
          <div className="marketTop">
            <button className="ticker" onClick={pick}>
              <Coin i={i} />
              <span>
                {tickers[i]}
                <span className="slash">/</span>USD
              </span>
              <ChevronDown size={18} />
            </button>
            <div className="quoteprice">
              <strong>${money(spot)}</strong>
              <span className={change < 0 ? "negative" : "positive"}>
                {change < 0 ? <ArrowDownRight /> : <ArrowUpRight />}
                {Math.abs(change).toFixed(2)}%
              </span>
            </div>
            <div className="high">
              <small>{period}h High</small>${money(Math.max(...prices))}
            </div>
            <div className="high">
              <small>{period}h Low</small>${money(Math.min(...prices))}
            </div>
          </div>
          <Price points={pts} period={period} setPeriod={P} />
          <div className="source">
            <span>
              <Activity size={14} /> Reflector Oracle <i /> 5m intervals
            </span>
            <span>
              <em className={live ? "live" : ""} />
              {live ? "Updated" : "Last observation"}{" "}
              {pts.length
                ? new Date(pts.at(-1)![0])
                    .toISOString()
                    .slice(live ? 11 : 5, 16)
                    .replace("T", " ") + " UTC"
                : "unavailable"}
            </span>
          </div>
        </section>
        <section className="payoff">
          <div className="title">
            <h2>{respond ? "Buyer payoff at expiry" : "Payoff at expiry"}</h2>
            <div className="legend">
              <span>
                <em className="live" />
                Profit
              </span>
              <span>
                <em style={{ background: "#cb433d" }} />
                Loss
              </span>
            </div>
          </div>
          <Payoff
            strike={+strike}
            qty={qty}
            premium={+premium}
            cap={+cap}
            put={put}
          />
        </section>
      </div>
      <section className="ticket">
        <div className="title">
          <h2>{respond ? "Respond to request" : "Trade options"}</h2>
          <span title="Proofs are generated on your device" className="privacy">
            <LockKeyhole size={13} />
            Private
          </span>
        </div>
        <div className="sides">
          {["Call", "Put"].map((s, j) => (
            <button
              key={s}
              onClick={() => update({ put: !!j })}
              className={put === !!j ? (j ? "bear" : "bull") : ""}
            >
              {j ? <TrendingDown /> : <TrendingUp />}
              {s}
            </button>
          ))}
        </div>
        <div className="field">
          <label>
            Expiry{" "}
            <span title="UTC">
              {new Date(expiry * 1000).toUTCString().slice(5, 22)} UTC
            </span>
          </label>
          <div className="terms">
            {[1, 4, 24, 168, 720].map((n) => (
              <button
                key={n}
                onClick={() => update({ term: n, requestedExpiry: undefined })}
                className={term === n ? "chosen" : ""}
              >
                {n < 24 ? n + "H" : n / 24 + "D"}
              </button>
            ))}
          </div>
        </div>
        {field("strike", "Strike price")}
        {field("exposure", "Exposure")}
        <div className="duo">
          {field("premium", "Premium")}
          {field("cap", "Payout cap")}
        </div>
        <div className="details">
          <p>
            Break-even <strong>{valid ? "$" + money(be) : "—"}</strong>
          </p>
          <p>
            Max profit{" "}
            <strong className="green">
              {valid ? "+$" + money(respond ? +premium : +cap - +premium) : "—"}
            </strong>
          </p>
          <p>
            Max loss{" "}
            <strong className="red">
              −${money(respond ? +cap - +premium : +premium)}
            </strong>
          </p>
          <p>
            Liquidation price{" "}
            <strong className="flex items-center gap-1">
              <ShieldCheck size={15} className="green" />
              None
            </strong>
          </p>
        </div>
        <button
          disabled={!valid || !live || !!busy}
          className="primary"
          onClick={action}
        >
          <LockKeyhole size={17} />
          {actionLabel()}
        </button>
        <div className="fine">
          {valid
            ? respond
              ? "Seller collateral · $" +
                money(+cap) +
                " · " +
                qty +
                " " +
                tickers[i]
              : "Fully collateralized · No liquidations"
            : "Cap must exceed premium and fit the payoff range."}
        </div>
      </section>
    </div>
  );
}
