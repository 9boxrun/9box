// GET /api/quote?legs=<token>:<wei>,...: what each amount of ETH buys right now, for up to ten coins.
import { fail, json } from "./_lib/http.js";
import { parseLegs, priceLegs } from "./_lib/nine.js";

export async function GET(request) {
  const legs = parseLegs(new URL(request.url).searchParams.get("legs"));
  if (!legs) return fail(400, "Give up to ten coins as token:wei, each coin once.");
  try {
    return json(200, { at: Math.floor(Date.now() / 1000), legs: await priceLegs(legs) }, { "cache-control": "public, max-age=0, s-maxage=3" });
  } catch (e) {
    console.error("quote failed", e?.shortMessage || e?.message);
    return fail(502, "Prices could not be read right now. Trying again shortly.");
  }
}
