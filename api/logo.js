// GET /api/logo?token=0x…: a Pons coin's logo as a 128 px WebP. Each logo is fetched from its host once and then kept.
import { logoImage } from "./_lib/logo.js";
import { logoOf } from "./_lib/market.js";
import { store } from "./_lib/store.js";

const none = (seconds) => new Response(null, { status: 404, headers: { "cache-control": `public, max-age=0, s-maxage=${seconds}` } });

export async function GET(request) {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return none(86_400);
  try {
    const address = await logoOf(token);
    if (!address) return none(3_600);
    const db = store();
    let image = await db?.logo(address).catch(() => null);
    if (!image) {
      image = await logoImage(address);
      await db?.keepLogo(address, image).catch((e) => console.error("logo not kept", e?.message));
    }
    return new Response(image, {
      headers: { "content-type": "image/webp", "cache-control": "public, max-age=604800, s-maxage=31536000, immutable", "content-security-policy": "default-src 'none'" },
    });
  } catch (e) {
    console.error("logo failed", token, e?.errors?.[0]?.message || e?.message);
    return none(10);
  }
}
