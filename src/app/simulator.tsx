"use client";
import { useState } from "react";
import type { Data } from "../market-data";
import { tickers } from "../protocol";
import { EXAMPLE_EXPOSURE, exampleTicket, type Ticket } from "../ticket";
import { money } from "./charts";
import { Segmented } from "./segmented";
import { Coin } from "./widgets";

const WIDTH = 500;
const HEIGHT = 200;
const [TOP, BOTTOM] = [24, 184];

const dollars = (value: number) =>
  "$" + money(Math.abs(value), Math.abs(value) < 100 ? 2 : 0);
const signed = (value: number) =>
  (value < -0.005 ? "−" : value > 0.005 ? "+" : "") + dollars(value);
function short(price: number) {
  if (price >= 1000) return "$" + (price / 1000).toFixed(1) + "k";
  return "$" + (price >= 1 ? +price.toFixed(2) : +price.toPrecision(3));
}

// The payoff of a trade that dealers would quote right now. Only the price at
// expiry is up to the visitor.
function Example({
  ticket,
  setPut,
  start,
}: {
  ticket: Ticket;
  setPut: (value: boolean) => void;
  start: () => void;
}) {
  const { i, put } = ticket;
  const symbol = tickers[i];
  const [strike, premium, cap] = [+ticket.strike, +ticket.premium, +ticket.cap];
  const quantity = EXAMPLE_EXPOSURE / strike;
  const sign = put ? -1 : 1;
  const limit = strike + (sign * cap) / quantity;
  const breakEven = strike + (sign * premium) / quantity;
  const reach = Math.abs(limit - strike);
  const [low, high] = put
    ? [limit - 0.4 * reach, strike + 0.8 * reach]
    : [strike - 0.8 * reach, limit + 0.4 * reach];

  // Keep the position on the axis, so that new prices do not move the handle.
  const [level, setLevel] = useState(0.68);
  const share = put ? 1 - level : level;
  const price = low + share * (high - low);
  const result = (at: number) =>
    Math.max(0, Math.min(cap, sign * (at - strike) * quantity)) - premium;
  const net = result(price);

  const x = (at: number) => ((at - low) / (high - low)) * WIDTH;
  const y = (value: number) =>
    TOP + ((cap - premium - value) / cap) * (BOTTOM - TOP);
  const line = (points: number[]) =>
    points
      .map((at, n) => (n ? "L" : "M") + x(at) + " " + y(result(at)))
      .join("");
  const area = (points: number[]) =>
    line(points) + `L${x(points.at(-1)!)} ${y(0)}L${x(points[0])} ${y(0)}Z`;
  const corners = put
    ? [low, limit, breakEven, strike, high]
    : [low, strike, breakEven, limit, high];
  const [first, second] = [corners.slice(0, 3), corners.slice(2)];
  const [loss, gain] = put ? [second, first] : [first, second];
  const color =
    net < 0 ? "var(--red)" : net > 0 ? "var(--green)" : "var(--ink)";
  const marks = [cap - premium, (cap - premium) / 2, 0, -premium];

  return (
    <div className="split simulator">
      <div>
        <span className="kicker">Payoff simulator</span>
        <h2>See your payoff at expiry.</h2>
        <p>
          A 7-day {symbol} {put ? "put" : "call"} with {dollars(1000)} of
          exposure, at about what the dealers charge right now. Drag the expiry
          price across the chart to see your profit or loss.
        </p>
        <dl className="exampleTerms">
          <div>
            <dt>Strike</dt>
            <dd>${money(strike)}</dd>
          </div>
          <div>
            <dt>Break-even</dt>
            <dd>${money(breakEven)}</dd>
          </div>
          <div>
            <dt>Premium / max loss</dt>
            <dd>{dollars(premium)}</dd>
          </div>
          <div>
            <dt>Payout cap</dt>
            <dd>{dollars(cap)}</dd>
          </div>
        </dl>
        <button className="secondary" onClick={start}>
          Edit {symbol} trade
        </button>
        <small>
          Estimated from the live price and the market&apos;s volatility. A
          dealer&apos;s firm quote can differ.
        </small>
      </div>
      <div className="experiment">
        <div className="simHead">
          <h3>
            <Coin i={i} />
            {symbol}
            <span>/USD</span>
          </h3>
          <Segmented
            label="Direction"
            value={put}
            onChange={setPut}
            options={[
              { value: false, label: "Call" },
              { value: true, label: "Put" },
            ]}
          />
        </div>
        <div className="demoNumbers">
          <label htmlFor="examplePrice">
            {symbol} at expiry<strong>${money(price)}</strong>
          </label>
          <div>
            Net result
            <b style={{ color }}>{signed(net)}</b>
          </div>
        </div>
        <div className="simPlot">
          <div className="simGrid" aria-hidden="true">
            <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
              <defs>
                <linearGradient id="gainArea" x2="0" y2="1">
                  <stop stopColor="var(--green)" stopOpacity=".34" />
                  <stop
                    offset="1"
                    stopColor="var(--green)"
                    stopOpacity=".015"
                  />
                </linearGradient>
                <linearGradient id="lossArea" x2="0" y2="1">
                  <stop stopColor="var(--red)" stopOpacity=".02" />
                  <stop offset="1" stopColor="var(--red)" stopOpacity=".22" />
                </linearGradient>
                <pattern
                  id="hatch"
                  width="8"
                  height="8"
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d="M0 8L8 0"
                    stroke="var(--green)"
                    strokeOpacity=".12"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              {Array.from({ length: 11 }, (_, n) => (
                <path
                  key={n}
                  d={"M" + n * 50 + " 0v200"}
                  stroke="var(--rule)"
                  strokeDasharray="2 4"
                />
              ))}
              {marks.map((value) => (
                <path
                  key={value}
                  d={`M0 ${y(value)}H${WIDTH}`}
                  stroke={value ? "var(--border)" : "var(--muted)"}
                  strokeDasharray={value ? "3 4" : "5 4"}
                />
              ))}
              <path d={area(loss)} fill="url(#lossArea)" />
              <path d={area(gain)} fill="url(#gainArea)" />
              <path d={area(gain)} fill="url(#hatch)" />
              <g
                strokeWidth="2.8"
                strokeLinejoin="round"
                fill="none"
                strokeLinecap="round"
              >
                <path d={line(loss)} stroke="var(--red)" />
                <path
                  d={line(gain)}
                  stroke="var(--green)"
                  className="gainLine"
                />
                <path
                  key={symbol + put}
                  pathLength="1"
                  className="trace simTrace"
                  d={line(corners)}
                />
              </g>
            </svg>
            {marks.map((value) => (
              <span
                key={value}
                className="axisLabel"
                style={{ top: (100 * y(value)) / HEIGHT + "%" }}
              >
                {signed(value)}
              </span>
            ))}
            <div className="guide" style={{ left: share * 100 + "%", color }}>
              <i style={{ top: (100 * y(net)) / HEIGHT + "%" }} />
            </div>
            <div className="axisPrices">
              {[0, 0.2, 0.4, 0.6, 0.8, 1].map((part) => (
                <span key={part}>{short(low + part * (high - low))}</span>
              ))}
            </div>
          </div>
          <input
            id="examplePrice"
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={share}
            onChange={(e) =>
              setLevel(put ? 1 - +e.target.value : +e.target.value)
            }
            aria-valuetext={`$${money(price)} ${symbol} at expiry, net ${signed(net)}`}
          />
        </div>
      </div>
    </div>
  );
}

export function Simulator({
  asset,
  data,
  time,
  fresh,
  put,
  setPut,
  start,
}: {
  asset: number;
  data: Data;
  time: number;
  fresh: boolean | undefined;
  put: boolean;
  setPut: (value: boolean) => void;
  start: (ticket: Ticket) => void;
}) {
  const ticket = exampleTicket(asset, put, data, time);
  if (ticket)
    return (
      <Example ticket={ticket} setPut={setPut} start={() => start(ticket)} />
    );
  return (
    <div className="split simulator">
      <div>
        <span className="kicker">Payoff simulator</span>
        <h2>See your payoff at expiry.</h2>
        <p>
          {fresh === undefined
            ? "Reading live prices from the oracle…"
            : "Live prices are unavailable right now. This page keeps trying."}
        </p>
      </div>
      <div className="experiment" />
    </div>
  );
}
