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
  type Terms,
} from "./protocol";
import type { Data, PricePoint } from "./market-data";
import { dealerPremium } from "./pricing";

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
    put: false,
    term: DURATIONS[0],
    strike: "45000",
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
  terms: Terms,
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

// What the dealer would charge at the latest price. The firm quote can differ
// if the oracle updates first.
export function estimatePremium(
  ticket: Ticket,
  points: PricePoint[],
  time: number,
) {
  const spot = points.at(-1)?.[1] ?? 0;
  const { quantity, expiry } = ticketValues(ticket, spot, time, false);
  if (!(+ticket.strike > 0 && +ticket.cap > 0) || quantity === "0") return "0";
  const premium = dealerPremium(
    ticket.i,
    {
      put: ticket.put,
      strike: units(ticket.strike),
      quantity,
      cap: units(ticket.cap),
    },
    points,
    expiry - time / 1000,
  );
  return String(fmt(premium));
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
