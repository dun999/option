import { sameHost } from "../../../server/same-host";

// The dealer runs as its own process and may be on another machine.
const dealer = process.env.DEALER_URL ?? "http://127.0.0.1:3148";
const MAX_BODY_BYTES = 12_000;
const TIMEOUT_MS = 45_000;

async function forward(path: string, init?: RequestInit) {
  try {
    const response = await fetch(dealer + path, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return Response.json(await response.json(), { status: response.status });
  } catch {
    return Response.json({ error: "The dealer is offline." }, { status: 503 });
  }
}

// Running without a dealer is normal. Do not report it as a failed request.
export async function GET() {
  const response = await forward("/status");
  return response.ok ? response : Response.json({ online: false });
}

export async function POST(req: Request) {
  if (!sameHost(req)) return new Response(null, { status: 403 });
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES)
    return Response.json(
      { error: "The request is too large." },
      { status: 413 },
    );
  return forward("/quote", { method: "POST", body });
}
