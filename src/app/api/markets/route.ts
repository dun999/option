import { createMarketCache } from "../../../market-cache";
import { markets } from "../../../markets";

const getMarkets = createMarketCache(markets);

export async function GET() {
  try {
    return Response.json(await getMarkets());
  } catch {
    return Response.json({ error: "Oracle unavailable" }, { status: 503 });
  }
}
