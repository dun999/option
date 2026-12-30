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
import type { Data } from "../market-data";
import type { DealerStatus } from "../vault/dealer-client";
import { tickers, fmt } from "../protocol";
import {
  allowed,
  DURATIONS,
  durationLabel,
  spotStrike,
  ticketValues,
  type Ticket,
} from "../ticket";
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
  const [filter, setFilter] = useState("All"),
    [query, setQuery] = useState("");
  const [sort, setSort] = useState("Featured");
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
          .includes(query.toLowerCase().trim()),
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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
                  onClick={() => setFilter(s)}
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
                onChange={(e) => setSort(e.target.value)}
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
                setQuery("");
                setFilter("All");
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        {(preview && !query.trim() ? rows.slice(0, 6) : rows).map(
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
      {preview && !query.trim() && rows.length > 6 && (
        <button className="moreMarkets" onClick={preview.launch}>
          View all {tickers.length} markets <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  );
}
// Exposure per dollar of premium, without false precision for short trades.
function multiple(exposure: number, premium: number) {
  if (!(premium > 0)) return 0;
  const ratio = exposure / premium;
  return ratio < 100 ? +ratio.toFixed(2) : Math.round(ratio);
}

export type Partner = "dealer" | "peer";
export function Trade({
  data,
  dealer,
  partner,
  setPartner,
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
  dealer: DealerStatus | undefined;
  partner: Partner;
  setPartner: (partner: Partner) => void;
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
  const [period, setPeriod] = useState(24);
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
  const withDealer = partner === "dealer" && !!dealer;
  const tooLong = (hours: number) => withDealer && hours > dealer.maxDays * 24;
  const overLimit = withDealer && (tooLong(term) || +cap > dealer.maxCap);
  const valid =
    [strike, exposure, premium, cap].every(
      (x) => Number(x) >= 0.000001 && Number(x) < 1e9,
    ) &&
    +cap > +premium &&
    qty > 0 &&
    qty < 1e9 &&
    (!put || +cap <= +strike * qty + 0.000001) &&
    !overLimit;
  const be = +strike + ((put ? -1 : 1) * +premium) / qty;
  function actionLabel() {
    if (busy) return busy;
    if (fresh === undefined) return "Checking price feed";
    if (!fresh) return "Live prices unavailable";
    if (!live) return "Market paused";
    if (!valid) return "Check trade terms";
    if (respond) return "Send private offer";
    return withDealer ? "Get a firm quote" : "Request private quote";
  }
  function note() {
    if (overLimit)
      return `The dealer quotes up to $${dealer.maxCap} and ${dealer.maxDays} days.`;
    if (!valid) return "Cap must exceed premium and fit the payoff range.";
    if (respond)
      return `Seller collateral · $${money(+cap)} · ${qty} ${tickers[i]}`;
    return withDealer
      ? "The dealer sees these terms. The public ledger does not."
      : "Fully collateralized · No liquidations";
  }
  function field(k: "premium" | "cap" | "strike" | "exposure", label: string) {
    return (
      <div className="field">
        <label htmlFor={k}>
          {label}
          {k === "strike" && (
            <button
              onClick={() => update({ strike: spotStrike(spot) })}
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
              {multiple(+exposure, +premium)}×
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
          <Price points={pts} period={period} setPeriod={setPeriod} />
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
            {DURATIONS.map((n) => (
              <button
                key={n}
                disabled={tooLong(n)}
                onClick={() => update({ term: n, requestedExpiry: undefined })}
                className={term === n ? "chosen" : ""}
              >
                {durationLabel(n)}
              </button>
            ))}
          </div>
        </div>
        {field("strike", "Strike price")}
        {field("exposure", "Exposure")}
        <div className="duo">
          {withDealer ? (
            <div className="field">
              <label htmlFor="premium">Est. premium</label>
              <div className="inputBox estimate">
                <span>$</span>
                <output id="premium">{money(+premium)}</output>
                <small>USD</small>
              </div>
            </div>
          ) : (
            field("premium", "Premium")
          )}
          {field("cap", "Payout cap")}
        </div>
        {!respond && (
          <div className="field" role="group" aria-label="Trade with">
            <label>
              Trade with
              {!dealer && <span>Dealer offline</span>}
            </label>
            <div className="terms">
              <button
                disabled={!dealer}
                className={withDealer ? "chosen" : ""}
                aria-pressed={withDealer}
                onClick={() => setPartner("dealer")}
              >
                Option dealer
              </button>
              <button
                className={withDealer ? "" : "chosen"}
                aria-pressed={!withDealer}
                onClick={() => setPartner("peer")}
              >
                Someone I know
              </button>
            </div>
          </div>
        )}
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
        <div className="fine">{note()}</div>
      </section>
    </div>
  );
}
