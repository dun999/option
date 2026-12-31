"use client";
import { useRef, useState, useEffect } from "react";
import {
  AreaChart,
  ChartNoAxesCombined,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { Segmented } from "./segmented";
export const money = (n: number, d = n < 1 ? 6 : n < 10 ? 4 : 2) =>
  n.toLocaleString("en-US", {
    maximumFractionDigits: d,
    minimumFractionDigits: Math.min(2, d),
  });
const green = "var(--green)",
  red = "var(--red)";
const stamp = (t: number) => new Date(t).toISOString().slice(11, 16);
function usePlot() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState([750, 300]);
  const [hover, setHover] = useState<number>();
  useEffect(() => {
    const el = ref.current!;
    const obs = new ResizeObserver(() =>
      setSize([el.clientWidth, el.clientHeight]),
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return {
    ref,
    w: size[0],
    h: size[1],
    hover,
    onMouseLeave: () => setHover(undefined),
    onMouseMove: (e: React.MouseEvent) =>
      setHover(e.clientX - e.currentTarget.getBoundingClientRect().left),
  };
}
export function Price({
  points,
  period,
  setPeriod,
}: {
  points: number[][];
  period: number;
  setPeriod: (n: number) => void;
}) {
  const { w, h, hover, ...bind } = usePlot();
  const [full, setFull] = useState(false),
    [fill, setFill] = useState(true);
  const data = points.slice(-period * 12 - 1);
  const left = 4,
    right = w - (w < 450 ? 66 : 88),
    top = 18,
    bottom = h - 34;
  const prices = data.map((a) => a[1]),
    lo = Math.min(...prices),
    hi = Math.max(...prices),
    span = hi - lo || hi * 0.01 || 1;
  const min = lo - span * 0.09,
    max = hi + span * 0.09;
  const x = (i: number) => left + (i * (right - left)) / (prices.length - 1);
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top);
  const path = prices
    .map((p, i) => (i ? "L" : "M") + x(i).toFixed(2) + "," + y(p).toFixed(2))
    .join("");
  const curr = prices.at(-1)!,
    color = "var(--accent)";
  const ix = Math.max(
    0,
    Math.min(
      prices.length - 1,
      Math.round(
        (((hover || 0) - left) / (right - left)) * (prices.length - 1),
      ),
    ),
  );
  const n = w < 500 ? 4 : 7;
  return (
    <div className={full ? "fullchart" : ""}>
      <div className="toolbar">
        <Segmented
          label="Chart range"
          className="compact"
          value={period}
          onChange={setPeriod}
          options={[1, 4, 12, 24].map((hours) => ({
            value: hours,
            label: hours + "H",
          }))}
        />
        <div className="chartTools">
          <button
            className="icon"
            title="Toggle chart fill"
            onClick={() => setFill(!fill)}
          >
            {fill ? <AreaChart /> : <ChartNoAxesCombined />}
          </button>
          <button
            className="icon"
            title="Toggle expanded view"
            onClick={() => setFull(!full)}
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>
      <div {...bind} className="pricePlot plot">
        {prices.length > 1 ? (
          <svg width={w} height={h}>
            <defs>
              <linearGradient id="area" x2="0" y2="1">
                <stop stopColor={color} stopOpacity=".18" />
                <stop offset="1" stopColor={color} stopOpacity=".005" />
              </linearGradient>
            </defs>
            {Array.from({ length: 5 }, (_, i) => {
              const v = min + (i * (max - min)) / 4;
              return (
                <g key={i}>
                  <path
                    className="gridline"
                    d={"M" + left + " " + y(v) + "H" + right}
                  />
                  <text
                    opacity={Math.abs(y(curr) - y(v)) < 20 ? 0 : 1}
                    x={w - 5}
                    y={y(v) + 4}
                    textAnchor="end"
                  >
                    {money(v, hi > 1000 ? 0 : undefined)}
                  </text>
                </g>
              );
            })}
            {Array.from({ length: n }, (_, j) => {
              const i = Math.round((j * (prices.length - 1)) / (n - 1));
              return (
                <g key={j}>
                  <path
                    className="gridline"
                    d={"M" + x(i) + " " + top + "V" + bottom}
                  />
                  <text x={x(i)} textAnchor={j ? "middle" : "start"} y={h - 8}>
                    {stamp(data[i][0])}
                  </text>
                </g>
              );
            })}
            {fill && (
              <path
                fill="url(#area)"
                d={path + "L" + right + " " + bottom + "H" + left + "Z"}
              />
            )}
            <path
              d={path}
              stroke={color}
              strokeWidth="2"
              strokeLinejoin="round"
              fill="none"
            />
            <path
              pathLength="1"
              key={period}
              className="trace priceTrace"
              d={path}
            />
            <path
              d={"M" + left + " " + y(curr) + "H" + right}
              stroke={color}
              opacity=".6"
              strokeDasharray="3 4"
            />
            <circle cx={right} cy={y(curr)} r="8" fill={color} opacity=".19" />
            <circle cx={right} cy={y(curr)} r="3.5" fill={color} />
            <rect
              x={right + 7}
              y={y(curr) - 11}
              rx="4"
              width={w - right - 7}
              height="22"
              fill={color}
            />
            <text
              style={{ fill: "var(--bg)", fontWeight: 650 }}
              x={(w + right + 7) / 2}
              y={y(curr) + 4}
              textAnchor="middle"
            >
              {money(curr, w < 450 && curr > 1000 ? 0 : undefined)}
            </text>
            {hover !== undefined && (
              <g>
                <path
                  stroke="#999"
                  strokeDasharray="3 4"
                  d={"M" + x(ix) + " 0V" + bottom}
                />
                <circle cx={x(ix)} cy={y(prices[ix])} r="4" fill={color} />
              </g>
            )}
          </svg>
        ) : (
          <div className="muted">Waiting for live prices</div>
        )}
        {hover !== undefined && data[ix] && (
          <span className="tip" style={{ left: Math.min(w - 150, x(ix) + 10) }}>
            {stamp(data[ix][0])} · ${money(prices[ix])}
          </span>
        )}
      </div>
    </div>
  );
}
export function Payoff({
  strike,
  qty,
  put,
  cap,
  premium,
  side = 0,
}: {
  strike: number;
  qty: number;
  put: boolean;
  cap: number;
  premium: number;
  // The buyer (0) or the seller (1), whose result is the exact opposite.
  side?: 0 | 1;
}) {
  const { w, h, hover, ...bind } = usePlot();
  if (!qty || !strike || premium >= cap || !premium || !cap)
    return (
      <div {...bind} className="payPlot muted">
        Choose a positive premium below the cap.
      </div>
    );
  const sign = put ? -1 : 1,
    be = strike + (sign * premium) / qty,
    limit = strike + (sign * cap) / qty;
  const lo = put
    ? Math.max(0, limit - (cap / qty) * 0.25)
    : Math.max(0, strike - (cap / qty) * 0.45);
  const hi = put ? strike + (cap / qty) * 0.45 : limit + (cap / qty) * 0.25;
  const [most, least] =
    side === 0 ? [cap - premium, -premium] : [premium, premium - cap];
  const left = w < 520 ? 43 : 66,
    right = w - 10,
    top = 26,
    bottom = h - 31;
  const x = (p: number) => left + ((p - lo) / (hi - lo)) * (right - left);
  const y = (v: number) => top + ((most - v) / cap) * (bottom - top);
  // A small premium puts its line almost on zero. Keep the labels apart.
  const labelY = (v: number) =>
    v < 0
      ? Math.max(y(v) + 4, y(0) + 18)
      : v > 0
        ? Math.min(y(v) + 4, y(0) - 10)
        : y(0) + 4;
  const calc = (p: number) => {
    const payout = Math.max(0, Math.min(cap, (p - strike) * qty * sign));
    return side === 0 ? payout - premium : premium - payout;
  };
  const outline = (a: number, b: number) => {
    const color = calc((a + b) / 2) < 0 ? red : green;
    const p = [a, ...[strike, limit].filter((i) => i > a && i < b), b];
    const path = p
      .map((v, i) => (i ? "L" : "M") + x(v) + " " + y(calc(v)))
      .join("");
    return (
      <g>
        <path
          d={path + "V" + y(0) + "H" + x(a) + "Z"}
          fill={color}
          opacity=".1"
        />
        <path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </g>
    );
  };
  const b = Math.max(lo, be);
  const spot = Math.max(
    lo,
    Math.min(hi, lo + (((hover || 0) - left) / (right - left)) * (hi - lo)),
  );
  return (
    <div {...bind} className="payPlot plot">
      <svg width={w} height={h}>
        {[most, 0, least].map((v) => (
          <g key={v}>
            <text
              x="1"
              y={labelY(v)}
              style={{ fill: v > 0 ? green : v < 0 ? red : "#999" }}
            >
              {v > 0 ? "+" : v < 0 ? "−" : ""}$
              {money(Math.abs(v), v % 1 && Math.abs(v) < 10 ? 2 : 0)}
            </text>
            <path
              d={"M" + left + " " + y(v) + "H" + right}
              className={v ? "gridline" : "zero"}
            />
          </g>
        ))}
        {Array.from({ length: w > 500 ? 6 : 4 }, (_, i) => {
          const v = lo + ((hi - lo) * i) / (w > 500 ? 5 : 3);
          return (
            <text
              key={i}
              x={x(v)}
              y={h - 6}
              textAnchor={v === lo ? "start" : v >= hi ? "end" : "middle"}
            >
              {money(v, v > 10 ? 0 : undefined)}
            </text>
          );
        })}
        {outline(lo, b)}
        {outline(b, hi)}
        {be > 0 && (
          <g>
            <path
              d={"M" + x(be) + " 20V" + bottom}
              stroke="var(--muted)"
              strokeDasharray="3 4"
            />
            <circle cx={x(be)} cy={y(0)} r="4" fill="var(--ink)" />
            <text
              style={{ fill: "var(--muted)" }}
              x={Math.max(85, Math.min(w - 85, x(be)))}
              y="12"
              textAnchor="middle"
            >
              Break-even ${money(be)}
            </text>
          </g>
        )}
        {hover !== undefined && (
          <circle cx={x(spot)} cy={y(calc(spot))} r="4" fill="white" />
        )}
      </svg>
      {hover !== undefined && (
        <span className="tip" style={{ left: Math.min(w - 165, x(spot) + 8) }}>
          ${money(spot)} → {calc(spot) < 0 ? "−" : "+"}$
          {money(Math.abs(calc(spot)))}
        </span>
      )}
    </div>
  );
}
