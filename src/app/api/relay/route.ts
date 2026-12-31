import { now } from "../../../protocol";
import { createRelay } from "../../../server/relay";
import { scheduleSnapshot } from "../../../server/snapshots";
import { sponsoredSend } from "../../../server/sponsors";

const send = sponsoredSend();
const relay = send && createRelay(now, scheduleSnapshot, send);

export async function POST(req: Request) {
  return (
    relay?.(req) ??
    Response.json(
      { error: "This server has no fee sponsor. Run npm run accounts." },
      { status: 503 },
    )
  );
}
