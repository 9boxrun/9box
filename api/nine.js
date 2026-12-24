// GET /api/nine: the nine picks with the numbers behind them. Public and the same for everyone.
import { leaveOut } from "./_lib/config.js";
import { json } from "./_lib/http.js";
import { nine } from "./_lib/nine.js";
import { store } from "./_lib/store.js";

export async function GET() {
  try {
    // Coins launched by agents here pay fees to 9box.run, so they are never picked.
    // The same goes for coins the people behind the site have a stake in.
    const ours = await Promise.resolve().then(() => store().agents({ limit: 200 })).then((a) => a.map((x) => x.token?.toLowerCase()), () => []);
    return json(200, await nine({ skip: [...ours.filter(Boolean), ...leaveOut()] }), { "cache-control": "public, max-age=0, s-maxage=120, stale-while-revalidate=3600" });
  } catch (e) {
    console.error("nine failed", e?.shortMessage || e?.message);
    return json(502, { error: "Robinhood Chain could not be read right now. Trying again shortly." });
  }
}
