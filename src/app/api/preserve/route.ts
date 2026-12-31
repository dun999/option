import { now } from "../../../protocol";
import { preserveStorage } from "../../../server/preserve";
import { sponsorPool } from "../../../server/sponsors";
import { sameHost } from "../../../server/same-host";

// The keeper calls this once in a while. Doing nothing is the normal result, and
// a repeated call cannot cost more than the first.
const INTERVAL_SECONDS = 3600;
let nextAt = 0;

export async function POST(req: Request) {
  if (!sameHost(req)) return new Response(null, { status: 403 });
  const pool = sponsorPool();
  if (!pool || now() < nextAt) return Response.json({ extended: 0 });
  nextAt = now() + INTERVAL_SECONDS;
  try {
    return Response.json({ extended: await pool(preserveStorage) });
  } catch (error) {
    console.warn("Unable to extend storage", error);
    return Response.json({ error: "Retry later" }, { status: 503 });
  }
}
