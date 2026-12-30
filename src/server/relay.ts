import type { xdr } from "@stellar/stellar-sdk";
import { calls } from "../chain";
import { ContractError } from "../contract-errors";
import { isScalar, MARKET_COUNT, type Proof } from "../protocol";
import { RELAY_UNCONFIRMED } from "../vault/relay-client";
import { sameHost } from "./same-host";
import { isExpiry } from "./snapshots";

// The keeper and the dealer share this limit with every browser.
const MAX_REQUESTS_PER_MINUTE = 30;
const MAX_BODY_BYTES = 12_000;
const MAX_SAMPLE_AGE_SECONDS = 86_400;

function isProof(input: unknown): input is Proof {
  if (!input || typeof input !== "object") return false;
  return (
    "p" in input &&
    typeof input.p === "string" &&
    "s" in input &&
    Array.isArray(input.s) &&
    input.s.every(isScalar)
  );
}

type Command = { operation: xdr.Operation; expiry?: number };

// Sponsor only the four public operations. Always build the XDR locally.
function parseCommand(input: unknown, time: number): Command {
  if (
    !input ||
    typeof input !== "object" ||
    !("method" in input) ||
    !("args" in input) ||
    !Array.isArray(input.args)
  )
    throw Error("Invalid relay request");

  const args: unknown[] = input.args;
  const [first, second] = args;
  switch (input.method) {
    case "open": {
      if (args.length !== 2 || !isProof(first) || !isProof(second)) break;
      const expiry = Number(first.s[3]);
      if (!isExpiry(expiry) || first.s[3] !== second.s[3]) break;
      return { operation: calls.open(first, second), expiry };
    }
    case "settle":
      if (args.length === 1 && isProof(first))
        return { operation: calls.settle(first) };
      break;
    case "withdraw":
      if (args.length === 2 && typeof first === "string" && isProof(second))
        return { operation: calls.withdraw(first, second) };
      break;
    case "sample":
      if (
        args.length === 1 &&
        isExpiry(first) &&
        first <= time &&
        first > time - MAX_SAMPLE_AGE_SECONDS
      )
        return { operation: calls.sample(first, 0, MARKET_COUNT) };
      break;
  }
  throw Error("Unsupported relay operation");
}

type Send = (operation: xdr.Operation) => Promise<string>;

export function createRelay(
  now: () => number,
  schedule: (expiry: number) => Promise<void>,
) {
  let queue = Promise.resolve();
  let resetAt = 0;
  let hits = 0;

  return async function relay(req: Request, send: Send) {
    if (!sameHost(req)) return new Response(null, { status: 403 });
    const time = now();
    if (time >= resetAt) {
      hits = 0;
      resetAt = time + 60;
    }
    if (
      ++hits > MAX_REQUESTS_PER_MINUTE ||
      Number(req.headers.get("content-length")) > MAX_BODY_BYTES
    )
      return new Response(null, { status: 429 });
    try {
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES)
        return new Response(null, { status: 429 });
      const { operation, expiry } = parseCommand(
        JSON.parse(new TextDecoder().decode(body)),
        time,
      );
      // A failed submission must not stall later users of the same sponsor.
      const job = queue.then(() => send(operation));
      queue = job.then(
        () => {},
        () => {},
      );
      const hash = await job;
      if (expiry !== undefined) {
        // This trade is already open. A local filesystem error must not
        // encourage the buyer to send the same transaction again.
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
