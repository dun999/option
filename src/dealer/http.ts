import { createServer, type IncomingMessage } from "node:http";
import { createLimiter } from "../server/limits";
import { isRecord } from "../validation";
import type { Dealer } from "./dealer";
import { Refusal } from "./policy";
import type { Profile } from "./profile";

const MAX_BODY_BYTES = 12_000;
const MAX_QUOTES_PER_MINUTE = 30;

async function readCode(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Refusal("The request is too large.");
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    // Report malformed JSON and a missing code in the same way.
  }
  if (!isRecord(body) || typeof body.code !== "string")
    throw new Refusal("Send a request code.");
  return body.code;
}

export function createDealerServer(
  { quote, ready }: Pick<Dealer, "quote" | "ready">,
  { name, maxCap, maxDays }: Pick<Profile, "name" | "maxCap" | "maxDays">,
  now: () => number,
  log: (...message: unknown[]) => void,
) {
  const allow = createLimiter(
    { perClient: MAX_QUOTES_PER_MINUTE, total: MAX_QUOTES_PER_MINUTE },
    now,
  );

  async function answer(req: IncomingMessage): Promise<[number, unknown]> {
    if (req.method === "GET" && req.url === "/status")
      return [200, { name, maxCap, maxDays, ready: ready() }];
    if (req.method !== "POST" || req.url !== "/quote")
      return [404, { error: "Not found" }];
    if (!allow())
      return [429, { error: "The dealer is busy. Retry in one minute." }];
    try {
      return [200, { code: await quote(await readCode(req)) }];
    } catch (error) {
      if (error instanceof Refusal) return [409, { error: error.message }];
      log("Quote failed", error instanceof Error ? error.message : error);
      return [
        503,
        { error: "The dealer cannot quote right now. Retry in a minute." },
      ];
    }
  }

  return createServer(async (req, res) => {
    const [status, body] = await answer(req);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
}
