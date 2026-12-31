import { now } from "../../../protocol";
import { clientAddress, createLimiter } from "../../../server/limits";
import { sameHost } from "../../../server/same-host";
import { isRecord } from "../../../validation";

// Dealers run as their own processes and may be on other machines. Every one
// gets the same request, and the trader picks among the answers.
const dealers = (
  process.env.DEALER_URLS ?? "http://127.0.0.1:3148,http://127.0.0.1:3149"
)
  .split(",")
  .filter(Boolean);
const MAX_BODY_BYTES = 12_000;
const TIMEOUT_MS = 30_000;
const allow = createLimiter({ perClient: 10, total: 30 }, now);

async function ask(dealer: string, path: string, init?: RequestInit) {
  try {
    const response = await fetch(dealer + path, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json();
    return isRecord(body) ? body : undefined;
  } catch {
    // A dealer that is offline does not take part.
    return undefined;
  }
}

async function statuses() {
  const answers = await Promise.all(
    dealers.map(async (url) => ({ url, status: await ask(url, "/status") })),
  );
  return answers.flatMap(({ url, status }) =>
    status && typeof status.name === "string" ? [{ url, status }] : [],
  );
}

export async function GET() {
  return Response.json((await statuses()).map(({ status }) => status));
}

export async function POST(req: Request) {
  if (!sameHost(req)) return new Response(null, { status: 403 });
  if (!allow(clientAddress(req)))
    return Response.json(
      { error: "Too many quotes. Retry in one minute." },
      { status: 429 },
    );
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES)
    return Response.json(
      { error: "The request is too large." },
      { status: 413 },
    );
  const online = await statuses();
  if (!online.length)
    return Response.json(
      { error: "No dealer is online right now." },
      { status: 503 },
    );
  const replies = await Promise.all(
    online.map(async ({ url, status }) => ({
      dealer: status.name,
      ...((await ask(url, "/quote", { method: "POST", body })) ?? {
        error: "This dealer did not answer.",
      }),
    })),
  );
  return Response.json(replies);
}
