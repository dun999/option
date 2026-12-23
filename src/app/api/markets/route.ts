import { markets, type Data } from "../../../markets";
let cache: Promise<Data> | undefined,
  refresh = 0;
export async function GET() {
  if (!cache || refresh < Date.now()) {
    cache = markets();
    refresh = Date.now() + 45000;
  }
  try {
    return Response.json(await cache);
  } catch {
    refresh = 0;
    return Response.json({ error: "Oracle unavailable" }, { status: 503 });
  }
}
