// GET /d/<id>, the address of a duel that people share. X and other sites read the title and picture here;
// a person goes straight on to the duel in the app.
import { SITE_URL } from "./_lib/config.js";
import { store } from "./_lib/store.js";
import { isId, linkOf, nameOf } from "../shared/duel.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = ({ title, text, tags = "", to, status = 200, cache }) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<meta name="description" content="${esc(text)}"><meta name="theme-color" content="#0d0628"><link rel="icon" href="/favicon.svg" type="image/svg+xml">${tags}
<script>location.replace(${JSON.stringify(to)})</script>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:14px;padding:24px;text-align:center;background:#0d0628;color:#f4f2ff;font:17px/1.5 system-ui,sans-serif}a{color:#cbbfff}</style></head>
<body><noscript><p>${esc(text)}</p></noscript><a href="${esc(to)}">Open the duel</a></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": cache, "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'" } },
  );

export async function GET(request) {
  const id = new URL(request.url).searchParams.get("id");
  let duel = null;
  try {
    duel = isId(id) ? await store()?.duel(id) : null;
  } catch (e) {
    console.error("open failed", e?.message);
    return page({ title: "A duel on 9box.run", text: "Nine coins against nine others for 24 hours.", to: `/app#duel=${id}`, cache: "no-store" });
  }
  if (!duel) return page({ title: "Duels on 9box.run", text: "Nine coins against nine others for 24 hours.", to: "/app#duel", status: 404, cache: "public, max-age=0, s-maxage=10" });
  const title = `${nameOf(id)} against ${nameOf(duel.vs)}`;
  const text = "Nine coins against nine others for 24 hours. No money, only the score. Open it to see who is ahead, or answer with your own nine.";
  const image = `${SITE_URL}/api/card?id=${id}`;
  const og = { "og:type": "website", "og:site_name": "9box.run", "og:url": linkOf(id, SITE_URL), "og:title": title, "og:description": text, "og:image": image, "og:image:width": 1200, "og:image:height": 630, "og:image:alt": `Two boards of nine coin logos: ${title}` };
  const tags = `<link rel="canonical" href="${esc(linkOf(id, SITE_URL))}">${Object.entries(og).map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join("")}<meta name="twitter:card" content="summary_large_image"><meta name="twitter:site" content="@9boxrun"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(text)}"><meta name="twitter:image" content="${esc(image)}">`;
  return page({ title, text, tags, to: `/app#duel=${id}`, cache: "public, max-age=0, s-maxage=86400" });
}
