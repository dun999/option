import { createServer, type IncomingMessage } from "node:http";
import { isRecord } from "../validation";
import type { Dealer } from "./dealer";
import { MAX_CAP_USD, MAX_DAYS, Refusal } from "./policy";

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
  { quote }: Pick<Dealer, "quote">,
  now: () => number,
  log: (...message: unknown[]) => void,
) {
  let resetAt = 0;
  let quotes = 0;

  async function answer(req: IncomingMessage): Promise<[number, unknown]> {
    if (req.method === "GET" && req.url === "/status")
      return [200, { maxCap: MAX_CAP_USD, maxDays: MAX_DAYS }];
    if (req.method !== "POST" || req.url !== "/quote")
      return [404, { error: "Not found" }];
    if (now() >= resetAt) {
      quotes = 0;
      resetAt = now() + 60;
    }
    if (++quotes > MAX_QUOTES_PER_MINUTE)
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
