// GET /api/logo?token=0x…: a Pons coin's logo as a 128 px WebP. Each logo is fetched from its host once and then kept.
// GET /api/logo?market=BTC: the logo of what a perp market follows.
import { MARKETS } from "../shared/perps.js";
import { logoImage, marketLogo } from "./_lib/logo.js";
import { logoOf } from "./_lib/market.js";
import { store } from "./_lib/store.js";

const none = (seconds) => new Response(null, { status: 404, headers: { "cache-control": `public, max-age=0, s-maxage=${seconds}` } });

const image = (bytes) =>
  new Response(bytes, {
    headers: { "content-type": "image/webp", "cache-control": "public, max-age=604800, s-maxage=31536000, immutable", "content-security-policy": "default-src 'none'" },
  });

export async function GET(request) {
  const query = new URL(request.url).searchParams;
  const market = query.get("market");
  if (market) {
    if (!Object.hasOwn(MARKETS, market)) return none(86_400);
    return marketLogo(MARKETS[market][2]).then(image, (e) => (console.error("logo failed", market, e?.message), none(10)));
  }
  const token = query.get("token") || "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return none(86_400);
  try {
    const address = await logoOf(token);
    if (!address) return none(3_600);
    const db = store();
    let kept = await db?.logo(address).catch(() => null);
    if (!kept) {
      kept = await logoImage(address);
      await db?.keepLogo(address, kept).catch((e) => console.error("logo not kept", e?.message));
    }
    return image(kept);
  } catch (e) {
    console.error("logo failed", token, e?.errors?.[0]?.message || e?.message);
    return none(10);
  }
}
