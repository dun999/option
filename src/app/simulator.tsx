"use client";
import { useState } from "react";
import { Coin } from "./widgets";

import { tickers } from "../protocol";
import { money } from "./charts";

export function Simulator({
  asset,
  mark,
  put,
  setPut,
  start,
}: {
  asset: number;
  mark: number;
  put: boolean;
  setPut: (value: boolean) => void;
  start: () => void;
}) {
  // Price is expressed as a percentage of the illustrative at-the-money strike.
  const symbol = tickers[asset];
  const display = (percent: number) => "$" + money((mark * percent) / 100);
  const short = (percent: number) => {
    const v = (mark * percent) / 100;
    return (
      "$" +
      (v >= 1000
        ? (v / 1000).toFixed(1) + "k"
        : v >= 1
          ? Number(v.toFixed(2))
          : Number(v.toPrecision(3)))
    );
  };
  const [level, setLevel] = useState(130);
  const price = put ? 200 - level : level;
  const net = Math.max(-100, Math.min(400, (level - 100) * 10 - 100));
  const signed = (net < 0 ? "−" : net > 0 ? "+" : "") + "$" + Math.abs(net);
  const x = price - (put ? 30 : 70),
    y = 76 - net * 0.16;
  return (
    <div className="split simulator">
      <div>
        <span className="kicker">Payoff simulator</span>
        <h2>See your payoff at expiry.</h2>
        <p>
          Try a {symbol} {put ? "put" : "call"} with $1,000 of exposure. Drag
          the expiry price across the chart to see your profit or loss.
        </p>
        <dl className="exampleTerms">
          <div>
            <dt>Strike</dt>
            <dd>{display(100)}</dd>
          </div>
          <div>
            <dt>Break-even</dt>
            <dd>{display(put ? 90 : 110)}</dd>
          </div>
          <div>
            <dt>Premium / max loss</dt>
            <dd>$100</dd>
          </div>
          <div>
            <dt>Payout cap</dt>
            <dd>$500</dd>
          </div>
        </dl>
        <button className="secondary" onClick={start}>
          Edit {symbol} trade
        </button>
        <small>
          Illustrative terms only. A counterparty must agree before the trade
          can open.
        </small>
      </div>
      <div className="experiment">
        <div className="simHead">
          <h3>
            <Coin i={asset} />
            {symbol}
            <span>/USD</span>
          </h3>
          <div className="simToggle">
            {["Call", "Put"].map((s, i) => (
              <button
                key={s}
                aria-pressed={put === !!i}
                onClick={() => setPut(!!i)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="demoNumbers">
          <label htmlFor="examplePrice">
            {symbol} at expiry<strong>{display(price)}</strong>
          </label>
          <div>
            Net result
            <b
              style={{
                color:
                  net < 0
                    ? "var(--red)"
                    : net > 0
                      ? "var(--green)"
                      : "var(--ink)",
              }}
            >
              {signed}
            </b>
          </div>
        </div>
        <div className="simPlot">
          <div className="simGrid" aria-hidden="true">
            <svg viewBox="0 0 500 200" preserveAspectRatio="none">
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
              {Array.from({ length: 11 }, (_, i) => (
                <path
                  key={i}
                  d={"M" + i * 50 + " 0v200"}
                  stroke="var(--rule)"
                  strokeDasharray="2 4"
                />
              ))}
              <path
                d="M0 24H500M0 88H500M0 184H500"
                stroke="var(--border)"
                strokeDasharray="3 4"
              />
              <path
                d="M0 152H500"
                stroke="var(--muted)"
                strokeDasharray="5 4"
              />
              <g transform={put ? "translate(500 0) scale(-1 1)" : undefined}>
                <path d="M0 152V184H150L200 152Z" fill="url(#lossArea)" />
                <path d="M200 152L400 24H500V152Z" fill="url(#gainArea)" />
                <path d="M200 152L400 24H500V152Z" fill="url(#hatch)" />
                <g
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                  fill="none"
                  strokeLinecap="round"
                >
                  <path d="M0 184H150L200 152" stroke="var(--red)" />
                  <path
                    d="M200 152L400 24H500"
                    stroke="var(--green)"
                    className="gainLine"
                  />
                  <path
                    key={put ? "put" : "call"}
                    pathLength="1"
                    className="trace simTrace"
                    d="M0 184H150L400 24H500"
                  />
                </g>
              </g>
            </svg>
            <span className="axisLabel" style={{ top: "12%" }}>
              +$400
            </span>
            <span className="axisLabel" style={{ top: "44%" }}>
              +$200
            </span>
            <span className="axisLabel" style={{ top: "76%" }}>
              $0
            </span>
            <span className="axisLabel" style={{ top: "92%" }}>
              −$100
            </span>
            <div
              className="guide"
              style={{
                left: x + "%",
                color: net < 0 ? "var(--red)" : "var(--green)",
              }}
            >
              <i style={{ top: y + "%" }} />
            </div>
            <div className="axisPrices">
              {[70, 90, 110, 130, 150, 170].map((p) => (
                <span key={p}>{short(put ? p - 40 : p)}</span>
              ))}
            </div>
          </div>
          <input
            id="examplePrice"
            type="range"
            min={put ? 30 : 70}
            max={put ? 130 : 170}
            value={price}
            onChange={(e) =>
              setLevel(
                put ? 200 - Number(e.target.value) : Number(e.target.value),
              )
            }
            aria-valuetext={
              display(price) + " " + symbol + " at expiry, net " + signed
            }
          />
        </div>
      </div>
    </div>
  );
}
