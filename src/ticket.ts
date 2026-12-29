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
import type { Data } from "./market-data";

export const DURATIONS = [1, 4, 24, 168, 720] as const;
export function initialTicket(): Ticket {
  return {
    i: 0,
    put: false,
    term: 168,
    strike: "45000",
    exposure: "1000",
    premium: "100",
    cap: "500",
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
export function expiration(index: number, term: number, time: number) {
  const target = time / 1000 + term * 3600;
  const d = new Date(
    Math.ceil(target / EXPIRY_INTERVAL_SECONDS) *
      EXPIRY_INTERVAL_SECONDS *
      1000,
  );
  if (index >= FIAT_MARKET_START) {
    while (
      [0, 6].includes(d.getUTCDay()) ||
      d.getUTCHours() >= 21 ||
      d.getUTCHours() < 1
    )
      d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0);
  }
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
