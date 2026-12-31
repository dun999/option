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
import { Segmented } from "./segmented";
import type { Data } from "../market-data";
import type { DealerStatus } from "../vault/dealer-client";
import { tickers, fmt, type Side } from "../protocol";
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
  fresh: boolean | undefined;
  select: (i: number) => void;
  preview?: { launch: () => void; choose: (i: number) => void };
}) {
  const [filter, setFilter] = useState("All"),
    [query, setQuery] = useState("");
  const [sort, setSort] = useState("Featured");
  // Some listed markets have no price on this network. Nobody can trade them.
  const priced = tickers.flatMap((sym, i) =>
    data.series[sym]?.length ? [{ sym, i }] : [],
  );
  const rows = priced
    .map(({ sym, i }) => {
      const series = data.series[sym],
        t = series.at(-1)![0];
      const a = series.filter((v) => v[0] >= t - 86400000).map((v) => v[1]);
      const last = a.at(-1)!,
        lo = Math.min(...a),
        hi = Math.max(...a);
      const ready = !!fresh && allowed(data, i, time);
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
        change: (last / a[0] - 1) * 100,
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
  const status = live
    ? "Updated " + new Date(update!).toISOString().slice(11, 16) + " UTC"
    : fresh === undefined
      ? "Reading live prices…"
      : "Live prices are unavailable. Trading is paused.";
  const count = priced.length ? `${priced.length} markets · ` : "";
  return (
    <div className={preview ? "directory preview" : "screen directory"}>
      {preview ? (
        <div className="previewHeading">
          <div>
            <h2>Options markets</h2>
            <p className="feed">
              {count}
              {live && "Reflector prices in USD "}
              <span className="freshStamp">{status}</span>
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
            {count}
            {live && "Reflector · "}
            {status}
          </p>
        </div>
      )}
      <div className="directoryBar">
        <label className="search">
          <Search size={17} />
          <input
            type="search"
            aria-label="Search markets"
            placeholder="Search markets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {!preview && (
          <div className="marketControls">
            <div className="filters">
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
        {!priced.length &&
          Array.from({ length: 6 }, (_, n) => (
            <div className="listing placeholder" key={n} aria-hidden="true" />
          ))}
        {priced.length > 0 && rows.length === 0 && (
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
                  aria-label={preview ? "Preview " + sym + "/USD" : undefined}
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
                    ${money(last)}
                    <small style={{ color }}>{delta}</small>
                  </span>
                  <span style={{ color }}>{delta}</span>
                  <span className="range">
                    <span>${money(lo)}</span>
                    <span className="meter" aria-hidden="true">
                      {hi > lo && (
                        <i
                          style={{
                            left: (100 * (last - lo)) / (hi - lo) + "%",
                          }}
                        />
                      )}
                    </span>
                    <span>${money(hi)}</span>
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
                      {preview ? "Preview" : ready ? "Trade" : "View"}
                    </span>
                    <ArrowUpRight size={16} />
                  </span>
                </button>
                {!preview &&
                  i === 2 &&
                  data.amm &&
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
          View all {priced.length} markets <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  );
}
// Exposure per dollar at risk, without false precision for short trades.
function multiple(exposure: number, stake: number) {
  if (!(stake > 0)) return 0;
  const ratio = exposure / stake;
  return ratio < 100 ? +ratio.toFixed(2) : Math.round(ratio);
}

export type Partner = "dealers" | "peer";
export function Trade({
  data,
  dealers,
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
  dealers: DealerStatus[];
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
  const { i, side, put, term, strike, premium, cap } = ticket;
  const selling = side === 1;
  const [period, setPeriod] = useState(24);
  const pts = data.series[tickers[i]] || [],
    prices = pts.slice(-period * 12 - 1).map((x) => x[1]);
  const spot = prices.at(-1) || 0,
    change = spot ? (spot / prices[0] - 1) * 100 : 0;
  const shown = (value: number) => (spot ? "$" + money(value) : "—");
  const { quantity, expiry, exposure } = ticketValues(
    ticket,
    spot,
    time,
    respond,
  );
  const qty = fmt(quantity);
  const live = fresh && allowed(data, i, time),
    inc = 10 ** (Math.floor(Math.log10(spot || 1)) - 2);
  const changeStrike = (n: number) =>
    update({ strike: String(+(+strike + inc * n).toFixed(6)) });
  const withDealers = partner === "dealers" && dealers.length > 0;
  // At least one dealer has to be able to answer.
  const quotable = (hours: number, payout: number) =>
    dealers.some(
      ({ maxDays, maxCap }) => hours <= maxDays * 24 && payout <= maxCap,
    );
  const tooLong = (hours: number) => withDealers && !quotable(hours, 0);
  const overLimit = withDealers && !quotable(term, +cap);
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
    return withDealers ? "Get firm quotes" : "Request private quote";
  }
  function note() {
    if (overLimit)
      return `Dealers cover up to $${Math.max(...dealers.map((d) => d.maxCap))} for this long.`;
    if (!valid) return "Cap must exceed premium and fit the payoff range.";
    if (selling)
      return `You lock $${money(+cap)} until expiry · ${qty} ${tickers[i]}`;
    return withDealers
      ? "The dealers see these terms. The public ledger does not."
      : "Fully collateralized · No liquidations";
  }
  function field(k: "premium" | "cap" | "strike" | "exposure", label: string) {
    return (
      <div className="field">
        <label htmlFor={k}>
          {label}
          {k === "strike" && (
            <button
              disabled={!live}
              onClick={() => update({ strike: spotStrike(spot) })}
              className="textlink"
            >
              Set to spot
            </button>
          )}
        </label>
        <div className="inputBox">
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
            <div className="steps">
              <button
                className="step"
                onClick={() => changeStrike(-1)}
                aria-label="Reduce strike"
              >
                <Minus />
              </button>
              <button
                className="step"
                onClick={() => changeStrike(1)}
                aria-label="Increase strike"
              >
                <Plus />
              </button>
            </div>
          ) : k === "exposure" ? (
            <b title="Exposure divided by what you put in. Not a guaranteed return.">
              {multiple(+exposure, selling ? +cap : +premium)}×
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
              <strong>{shown(spot)}</strong>
              <span className={change < 0 ? "negative" : "positive"}>
                {change < 0 ? <ArrowDownRight /> : <ArrowUpRight />}
                {Math.abs(change).toFixed(2)}%
              </span>
            </div>
            <div className="high">
              <small>{period}h High</small>
              {shown(Math.max(...prices))}
            </div>
            <div className="high">
              <small>{period}h Low</small>
              {shown(Math.min(...prices))}
            </div>
          </div>
          <Price points={pts} period={period} setPeriod={setPeriod} />
          <div className="source">
            <span>
              <Activity size={14} /> Reflector Oracle{" "}
              <span className="interval">5m intervals</span>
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
            <h2>Your payoff at expiry</h2>
            <div className="legend">
              <span>
                <em className="live" />
                Profit
              </span>
              <span>
                <em style={{ background: "var(--red)" }} />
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
            side={side}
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
        <Segmented
          label="Direction"
          className="sides"
          value={put}
          onChange={(put) => update({ put })}
          options={[
            {
              value: false,
              label: "Call",
              icon: <TrendingUp />,
              tone: "bull",
            },
            { value: true, label: "Put", icon: <TrendingDown />, tone: "bear" },
          ]}
        />
        <Segmented<Side>
          label="Buy or sell"
          value={side}
          onChange={(side) => update({ side })}
          options={[
            { value: 0, label: "Buy", disabled: respond && selling },
            { value: 1, label: "Sell", disabled: respond && !selling },
          ]}
        />
        <div className="field">
          <div className="fieldLabel">
            Expiry
            <span>
              {new Date(expiry * 1000).toUTCString().slice(5, 22)} UTC
            </span>
          </div>
          <Segmented
            label="Expiry"
            value={term}
            onChange={(term) => update({ term, requestedExpiry: undefined })}
            options={DURATIONS.map((hours) => ({
              value: hours,
              label: durationLabel(hours),
              disabled: tooLong(hours),
            }))}
          />
        </div>
        {field("strike", "Strike price")}
        {field("exposure", "Exposure")}
        <div className="duo">
          {withDealers ? (
            <div className="field">
              <label htmlFor="premium">
                {selling ? "Est. income" : "Est. premium"}
              </label>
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
          <div className="field">
            <div className="fieldLabel">
              Trade with
              <span>
                {dealers.length
                  ? dealers.map(({ name }) => name).join(" · ")
                  : "Dealers offline"}
              </span>
            </div>
            <Segmented<Partner>
              label="Trade with"
              value={withDealers ? "dealers" : "peer"}
              onChange={setPartner}
              options={[
                {
                  value: "dealers",
                  label: "Dealers",
                  disabled: !dealers.length,
                },
                { value: "peer", label: "Someone I know" },
              ]}
            />
          </div>
        )}
        <div className="details">
          <p>
            Break-even <strong>{valid ? "$" + money(be) : "—"}</strong>
          </p>
          <p>
            Max profit{" "}
            <strong className="green">
              {valid ? "+$" + money(selling ? +premium : +cap - +premium) : "—"}
            </strong>
          </p>
          <p>
            Max loss{" "}
            <strong className="red">
              −${money(selling ? +cap - +premium : +premium)}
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
