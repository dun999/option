import type { xdr } from "@stellar/stellar-sdk";
import { calls } from "../chain";
import { ContractError } from "../contract-errors";
import {
  isProof,
  MARKET_COUNT,
  type Proof,
  type SIGNAL_COUNTS,
} from "../protocol";
import { isRecord } from "../validation";
import { RELAY_UNCONFIRMED, type RelayCommand } from "../vault/relay-client";
import { clientAddress, createLimiter } from "./limits";
import { sameHost } from "./same-host";
import { isExpiry } from "./snapshots";

// The keeper and the dealers share the total with every browser.
const LIMITS = { perClient: 20, total: 90 };
const MAX_BODY_BYTES = 12_000;
const MAX_SAMPLE_AGE_SECONDS = 86_400;

// Accept only the venue's own operations in the form its clients send them.
export function parseCommand(input: unknown, time: number): RelayCommand {
  if (!isRecord(input) || !Array.isArray(input.args))
    throw Error("Invalid relay request");
  const { method } = input;
  const args: unknown[] = input.args;
  const [first, second] = args;
  if (args.length === 2) {
    const [one, two] = [first, second] as [Proof, Proof];
    const are = (a: Circuit, b: Circuit) =>
      isProof(first, a) && isProof(second, b);
    if (
      method === "open" &&
      are("fund", "fund") &&
      isExpiry(expiryOf(one)) &&
      expiryOf(one) === expiryOf(two)
    )
      return [method, one, two];
    if (method === "close" && are("close", "close")) return [method, one, two];
    if (method === "transfer" && are("transfer", "spend"))
      return [method, one, two];
    if (
      method === "spend" &&
      typeof first === "string" &&
      isProof(second, "spend")
    )
      return [method, first, second];
  }
  if (args.length === 1) {
    if (method === "settle" && isProof(first, "settle")) return [method, first];
    if (
      method === "sample" &&
      isExpiry(first) &&
      first <= time &&
      first > time - MAX_SAMPLE_AGE_SECONDS
    )
      return [method, first];
  }
  throw Error("Unsupported relay operation");
}

type Circuit = keyof typeof SIGNAL_COUNTS;
const expiryOf = (funding: Proof) => Number(funding.s[4]);

export function operationOf(command: RelayCommand): xdr.Operation {
  switch (command[0]) {
    case "open":
      return calls.open(command[1], command[2]);
    case "close":
      return calls.close(command[1], command[2]);
    case "transfer":
      return calls.transfer(command[1], command[2]);
    case "spend":
      return calls.spend(command[1], command[2]);
    case "settle":
      return calls.settle(command[1]);
    case "sample":
      return calls.sample(command[1], 0, MARKET_COUNT);
  }
}

type Send = (operation: xdr.Operation) => Promise<string>;

export function createRelay(
  now: () => number,
  schedule: (expiry: number) => Promise<void>,
  send: Send,
) {
  const allow = createLimiter(LIMITS, now);

  return async function relay(req: Request) {
    if (!sameHost(req)) return new Response(null, { status: 403 });
    if (
      !allow(clientAddress(req)) ||
      Number(req.headers.get("content-length")) > MAX_BODY_BYTES
    )
      return new Response(null, { status: 429 });
    try {
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES)
        return new Response(null, { status: 429 });
      const command = parseCommand(
        JSON.parse(new TextDecoder().decode(body)),
        now(),
      );
      const hash = await send(operationOf(command));
      if (command[0] === "open") {
        // This trade is already open. A local filesystem error must not
        // encourage the trader to send the same transaction again.
        const expiry = expiryOf(command[1]);
        try {
          await schedule(expiry);
        } catch {
          console.warn("Unable to queue public expiry", expiry);
        }
      }
      return Response.json({ hash });
    } catch (cause) {
      // Contract messages are safe to share. Other failures may not be, and
      // the transaction could still have reached the ledger.
      const error =
        cause instanceof ContractError ? cause.message : RELAY_UNCONFIRMED;
      return Response.json({ error }, { status: 409 });
    }
  };
}
