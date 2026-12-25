// GET /api/perps: the perp markets the Mixed Nine can use, read from Lighter, and the eight it starts with.
import { json } from "./_lib/http.js";
import { pickEight, readMarkets } from "../shared/perps.js";

export async function GET() {
  try {
    const d = await readMarkets();
    return json(200, { ...d, picks: pickEight(d.markets) }, { "cache-control": "public, max-age=0, s-maxage=5, stale-while-revalidate=30" });
  } catch (e) {
    console.error("perps failed", e?.message);
    return json(502, { error: "Lighter could not be read right now. Trying again shortly." });
  }
}
