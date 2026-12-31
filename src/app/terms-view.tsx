import { fmt, parseTrade, tickers, type Side, type Terms } from "../protocol";
import { money, Payoff } from "./charts";
import { Coin } from "./widgets";

export const utc = (s: number) =>
  new Date(s * 1000).toUTCString().slice(5, 22) + " UTC";

export const countdown = (seconds: number) =>
  `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

export function summary(terms: Terms) {
  const { market, put, strike } = parseTrade(terms);
  return (
    tickers[market] +
    "/USD · " +
    (put ? "Put" : "Call") +
    " · $" +
    money(fmt(strike))
  );
}
export function TermsView({
  terms,
  side = 0,
  graph = false,
}: {
  terms: Terms;
  side?: Side;
  graph?: boolean;
}) {
  const { market, put, strike, quantity, premium, cap, expiry } =
    parseTrade(terms);
  return (
    <div className="order">
      <h2 className="orderTitle">
        <Coin i={market} />
        {summary(terms)}
      </h2>
      <p>
        {fmt(quantity)} {tickers[market]} · Expires {utc(expiry)}
      </p>
      <p>
        Premium ${money(fmt(premium))} · Cap ${money(fmt(cap))}
      </p>
      {graph && (
        <Payoff
          strike={fmt(strike)}
          qty={fmt(quantity)}
          premium={fmt(premium)}
          cap={fmt(cap)}
          put={put}
          side={side}
        />
      )}
    </div>
  );
}
