import {
  EXPIRY_INTERVAL_SECONDS,
  FIAT_MARKET_START,
  tickers,
  parseTrade,
  now,
  random,
  units,
  fmt,
  isTerms,
  other,
  pot,
  type Side,
  type Terms,
} from "./protocol";
import type { Request } from "./vault/model";
import type { Data } from "./market-data";
import {
  cappedOption,
  deviation,
  estimatePrice,
  fairValue,
  volatilityUntil,
} from "./pricing";

// Hours until expiry. The shortest lets a whole trade finish within minutes.
export const DURATIONS = [1 / 12, 1, 4, 24, 168, 720] as const;
export function durationLabel(hours: number) {
  if (hours < 1) return Math.round(hours * 60) + "M";
  return hours < 24 ? hours + "H" : hours / 24 + "D";
}
// Quote large prices to the cent and small ones to six significant digits.
export const spotStrike = (spot: number) =>
  String(spot >= 1000 ? +spot.toFixed(2) : +spot.toPrecision(6));

// A 1% move past the strike reaches the cap, which is a realistic range for a
// trade that lasts minutes.
export function initialTicket(): Ticket {
  return {
    i: 0,
    side: 0,
    put: false,
    term: DURATIONS[0],
    // Set to the live price as soon as it is known.
    strike: "",
    exposure: "10000",
    premium: "20",
    cap: "100",
  };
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
// Forex and gold do not trade at weekends. The daily window is conservative.
export function isMarketOpen(index: number, date: Date) {
  if (index < FIAT_MARKET_START) return true;
  const hour = date.getUTCHours();
  return ![0, 6].includes(date.getUTCDay()) && hour >= 1 && hour < 21;
}

export function expiration(index: number, term: number, time: number) {
  const target = time / 1000 + term * 3600;
  const d = new Date(
    Math.ceil(target / EXPIRY_INTERVAL_SECONDS) *
      EXPIRY_INTERVAL_SECONDS *
      1000,
  );
  while (!isMarketOpen(index, d)) d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0);
  return d.getTime() / 1000;
}
export type Ticket = {
  i: number;
  // Buy the option (0) or sell it (1).
  side: Side;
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
  { terms, side }: Pick<Request, "terms" | "side">,
  spot: number,
  time: number,
): Ticket {
  const {
    market: i,
    expiry,
    put,
    strike,
    premium,
    cap,
    quantity,
  } = parseTrade(terms);
  const term = [...DURATIONS].sort(
    (a, b) =>
      Math.abs(expiration(i, a, time) - expiry) -
      Math.abs(expiration(i, b, time) - expiry),
  )[0];
  return {
    i,
    side: other(side),
    term,
    put,
    strike: String(fmt(strike)),
    premium: String(fmt(premium)),
    cap: String(fmt(cap)),
    exposure: String(+(spot * fmt(quantity)).toFixed(6)),
    requestedExpiry: expiry,
    requestedQuantity: quantity,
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

// What dealers would charge or pay at the latest price. Their firm quotes
// differ a little, because each has its own view of risk.
export function estimatePremium(ticket: Ticket, data: Data, time: number) {
  const ticker = tickers[ticket.i];
  const spot = data.series[ticker]?.at(-1)?.[1];
  const volatility = data.volatility?.[ticker];
  if (!spot || !volatility) return "0";
  const { quantity, expiry } = ticketValues(ticket, spot, time, false);
  if (!(+ticket.strike > 0 && +ticket.cap > 0) || quantity === "0") return "0";
  const option = cappedOption({
    put: ticket.put,
    strike: units(ticket.strike),
    quantity,
    cap: units(ticket.cap),
  });
  const seconds = expiry - time / 1000;
  return String(
    fmt(estimatePrice(option, spot, volatility, seconds, ticket.side === 1)),
  );
}

// An at-the-money trade in one market with a cap it can realistically reach:
// two standard deviations away.
export const EXAMPLE_EXPOSURE = 1000;
export function exampleTicket(
  i: number,
  put: boolean,
  data: Data,
  time: number,
): Ticket | undefined {
  const ticker = tickers[i];
  const spot = data.series[ticker]?.at(-1)?.[1];
  const volatility = data.volatility?.[ticker];
  if (!spot || !volatility) return;
  const term = 168;
  const annual = volatilityUntil(volatility, term * 3600);
  const reach = 2 * deviation(annual, term * 3600);
  const ticket: Ticket = {
    i,
    side: 0,
    put,
    term,
    strike: spotStrike(spot),
    exposure: String(EXAMPLE_EXPOSURE),
    premium: "0",
    cap: String(+(EXAMPLE_EXPOSURE * reach).toPrecision(2)),
  };
  const premium = estimatePremium(ticket, data, time);
  return +premium > 0 && +premium < +ticket.cap
    ? { ...ticket, premium }
    : undefined;
}

// What a position is worth now without any dealer's margin, in dollars. The
// seller's side is worth the rest of the money in the trade.
export function positionValue(
  terms: Terms,
  side: Side,
  data: Data,
  time: number,
) {
  const trade = parseTrade(terms);
  const ticker = tickers[trade.market];
  const spot = data.series[ticker]?.at(-1)?.[1];
  const volatility = data.volatility?.[ticker];
  if (!spot || !volatility || !allowed(data, trade.market, time)) return;
  const seconds = trade.expiry - time / 1000;
  const annual = volatilityUntil(volatility, seconds);
  const value = fairValue(cappedOption(trade), spot, annual, seconds);
  return side === 0 ? value : fmt(pot(terms)) - value;
}

// Build exactly the values shown by the ticket. Expiry is in ledger seconds,
// whereas time and chart timestamps are in browser milliseconds.
export function draftTerms(
  ticket: Ticket,
  spot: number,
  time: number,
  responding: boolean,
): Terms {
  const { expiry, quantity } = ticketValues(ticket, spot, time, responding);
  const timestamp = now();
  const terms = {
    t: [
      String(ticket.i),
      ticket.put ? "1" : "0",
      units(ticket.strike),
      quantity,
      units(ticket.premium),
      units(ticket.cap),
      "0",
      "0",
      random(),
    ],
    expiry,
    deadline: Math.min(timestamp + 1800, expiry - 60),
  };
  if (!isTerms(terms) || terms.deadline <= timestamp)
    throw Error("Expired or invalid quote");
  return terms;
}
