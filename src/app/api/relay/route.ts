import { Keypair } from "@stellar/stellar-sdk";
import { send } from "../../../chain";
import { now } from "../../../protocol";
import { createRelay } from "../../../server/relay";
import { scheduleSnapshot } from "../../../server/snapshots";

const relay = createRelay(now, scheduleSnapshot);

export async function POST(req: Request) {
  const secret = process.env.SPONSOR_SECRET;
  if (!secret)
    return Response.json(
      { error: "Run the Testnet account setup to enable sponsorship" },
      { status: 503 },
    );
  return relay(req, (operation) => send(Keypair.fromSecret(secret), operation));
}
