// GET /api/card?id=…: a duel's picture for link cards. With &score=1 it shows the score of that moment, to save or post.
import { duelCard } from "./_lib/card.js";
import { withScores } from "./_lib/duel.js";
import { fail, handler } from "./_lib/http.js";
import { logoImage } from "./_lib/logo.js";
import { store } from "./_lib/store.js";
import { isId, nameOf } from "../shared/duel.js";

const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(no, ms, new Error("logo took too long")))]);

async function artOf(db, coins) {
  const by = new Map(coins.map((c) => [c.token, c.art]));
  const out = new Map();
  await Promise.all([...by].map(async ([token, address]) => {
    if (!address) return;
    try {
      const kept = await db.logo(address).catch(() => null);
      const bytes = kept || (await soon(logoImage(address), 12_000));
      if (!kept) await db.keepLogo(address, bytes).catch(() => {});
      out.set(token, bytes);
    } catch (e) {
      console.error("card logo failed", token, e?.message);
    }
  }));
  return { art: out, whole: [...by].every(([token, address]) => !address || out.has(token)) };
}

export const GET = handler(async (request) => {
  const query = new URL(request.url).searchParams;
  const id = query.get("id");
  const db = store();
  const duel = isId(id) ? await db.duel(id) : null;
  if (!duel) return fail(404, "That duel does not exist.");
  const live = query.get("score") === "1";
  const { art, whole } = await artOf(db, [...duel.a, ...duel.b]);
  const [d] = live ? await withScores(db, [duel], { settle: 1 }) : [{ ...duel, final: false }];
  const image = await duelCard(d, art, { live });
  // A picture with a logo missing is not kept for long: the next one may have it.
  const keep = !whole ? "public, max-age=0, s-maxage=15" : !live ? "public, max-age=86400, s-maxage=31536000, immutable" : d.final ? "public, max-age=3600, s-maxage=86400" : "public, max-age=0, s-maxage=15";
  return new Response(image, {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": keep,
      "content-security-policy": "default-src 'none'",
      ...(live && { "content-disposition": `inline; filename="9box-${nameOf(id).toLowerCase().replace(" ", "-")}.jpg"` }),
    },
  });
});
