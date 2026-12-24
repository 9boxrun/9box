// GET /api/coin?token=0x…: one Pons coin: price, chart, trades and creator fees. Public and the same for everyone.
import { fail, json } from "./_lib/http.js";
import { coin } from "./_lib/market.js";

export async function GET(request) {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return fail(400, "That is not a coin address.");
  try {
    return json(200, await coin(token), { "cache-control": "public, max-age=0, s-maxage=10, stale-while-revalidate=600" });
  } catch (e) {
    if (e?.status) return fail(e.status, e.message);
    console.error("coin failed", e?.shortMessage || e?.message);
    return fail(502, "Robinhood Chain could not be read right now. Try again in a moment.");
  }
}
