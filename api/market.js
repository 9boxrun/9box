// GET /api/market: the last 24 hours on Pons, for ETH-paired coins. Public and the same for everyone.
import { json } from "./_lib/http.js";
import { market } from "./_lib/market.js";

export async function GET() {
  try {
    return json(200, await market(), { "cache-control": "public, max-age=0, s-maxage=10, stale-while-revalidate=86400" });
  } catch (e) {
    console.error("market failed", e?.shortMessage || e?.message);
    return json(502, { error: "Robinhood Chain could not be read right now. Trying again shortly." });
  }
}
