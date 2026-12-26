// GET /api/nine: the nine picks with the numbers behind them. Public and the same for everyone.
import { json } from "./_lib/http.js";
import { today } from "./_lib/nine.js";

export async function GET() {
  try {
    return json(200, await today(), { "cache-control": "public, max-age=0, s-maxage=120, stale-while-revalidate=3600" });
  } catch (e) {
    console.error("nine failed", e?.shortMessage || e?.message);
    return json(502, { error: "Robinhood Chain could not be read right now. Trying again shortly." });
  }
}
