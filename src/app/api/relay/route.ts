import { mkdir, writeFile } from "node:fs/promises";
import deployment from "../../../deployment.json";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, send } from "../../../chain";
import { now } from "../../../protocol";
let queue = Promise.resolve<unknown>(null);
let until = 0,
  hits = 0;
export async function POST(req: Request) {
  if (!process.env.SPONSOR_SECRET)
    return Response.json(
      { error: "Run the Testnet account setup to enable sponsorship" },
      { status: 503 },
    );
  if (
    req.headers.get("origin") &&
    new URL(req.headers.get("origin")!).host !== req.headers.get("host")
  )
    return new Response(null, { status: 403 });
  if (until < now()) {
    hits = 0;
    until = now() + 60;
  }
  if (++hits > 15 || Number(req.headers.get("content-length")) > 12000)
    return new Response(null, { status: 429 });
  try {
    const sponsor = Keypair.fromSecret(process.env.SPONSOR_SECRET);
    const { method, args } = await req.json();
    let op;
    if (method === "open") op = calls.open(args[0], args[1]);
    else if (method === "settle") op = calls.settle(args[0]);
    else if (method === "withdraw") op = calls.withdraw(args[0], args[1]);
    else if (method === "sample" && args[0] <= now() && args[0] > now() - 86400)
      op = calls.sample(args[0], 0, 25);
    else throw Error();
    const job = queue.then(() => send(sponsor, op));
    queue = job.catch(() => null);
    const hash = await job;
    if (method === "open") {
      const dir = "build/expiries/" + deployment.id;
      const expiry = Number(args[0].s[3]);
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(dir + "/" + expiry, "");
      } catch {
        console.warn("Unable to queue public expiry", expiry);
      }
    }
    return Response.json({ hash });
  } catch {
    return Response.json(
      {
        error:
          "Testnet could not confirm this operation. Sync the vault and check the quote deadline before retrying.",
      },
      { status: 409 },
    );
  }
}
