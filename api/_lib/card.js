// Draws a duel as a 1200 by 630 picture for X and other sites that show link cards.
// A server has no fonts, so letters are drawn as shapes from a font file, and a character the font
// does not have is left out.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import opentype from "opentype.js";
import sharp from "sharp";
import { ahead, nameOf, points } from "../../shared/duel.js";

const W = 1200;
const H = 630;
const TILE = 112;
const GAP = 14;
const BOARD = TILE * 3 + GAP * 2;
const TOP = 170;
const LEFT = { a: 92, b: W - 92 - BOARD };

const files = createRequire(import.meta.url);
const load = (path) => {
  const b = readFileSync(path);
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
let fonts;
const font = (bold) => {
  fonts ??= {
    bold: load(files.resolve("@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-700-normal.woff")),
    plain: load(files.resolve("@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-500-normal.woff")),
  };
  return bold ? fonts.bold : fonts.plain;
};

export const drawable = (text) => [...String(text)].filter((c) => c === " " || font(true).charToGlyphIndex(c) > 0).join("").trim();

// One line of text as an SVG path. `at` is start, middle or end; too long a line gets smaller, down to 60%.
export function line(text, x, y, size, { bold = true, fill = "#fff", at = "start", max = Infinity } = {}) {
  const f = font(bold);
  const t = drawable(text);
  if (!t) return "";
  const spacing = { letterSpacing: bold ? -0.02 : 0 };
  let s = size;
  let w = f.getAdvanceWidth(t, s, spacing);
  if (w > max) {
    s = Math.max(size * 0.6, (s * max) / w);
    w = f.getAdvanceWidth(t, s, spacing);
  }
  const left = at === "middle" ? x - w / 2 : at === "end" ? x - w : x;
  return `<path fill="${fill}" d="${f.getPath(t, left, y, s, spacing).toPathData(1)}"/>`;
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const when = (sec) => `${DAY.format(sec * 1000)} UTC`;
const spot = (i) => ({ x: (i % 3) * (TILE + GAP), y: Math.floor(i / 3) * (TILE + GAP) });

function background({ glow }) {
  const board = (k) => `<rect x="${LEFT[k] - 18}" y="${TOP - 18}" width="${BOARD + 36}" height="${BOARD + 36}" rx="34" fill="#170d47" fill-opacity=".78" stroke="${glow === k ? "#d9ccff" : "#8f83d6"}" stroke-opacity="${glow === k ? ".95" : ".5"}" stroke-width="${glow === k ? 3 : 1.5}"/>`;
  return `<defs>
    <radialGradient id="l" cx="0" cy=".2" r="1"><stop offset="0" stop-color="#5a3cff"/><stop offset=".55" stop-color="#2a12a0" stop-opacity=".65"/><stop offset="1" stop-color="#0d0628" stop-opacity="0"/></radialGradient>
    <radialGradient id="r" cx="1" cy=".9" r=".95"><stop offset="0" stop-color="#a03cf6"/><stop offset=".55" stop-color="#4a17b5" stop-opacity=".6"/><stop offset="1" stop-color="#0d0628" stop-opacity="0"/></radialGradient>
    <pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse"><path fill="#080220" fill-opacity=".5" fill-rule="evenodd" d="M0 0h10v10H0ZM2.8 1.5h4.4a1.3 1.3 0 0 1 1.3 1.3v4.4a1.3 1.3 0 0 1-1.3 1.3H2.8a1.3 1.3 0 0 1-1.3-1.3V2.8a1.3 1.3 0 0 1 1.3-1.3Z"/></pattern>
  </defs>
  <rect width="${W}" height="${H}" fill="#0d0628"/><rect width="${W}" height="${H}" fill="url(#l)"/><rect width="${W}" height="${H}" fill="url(#r)"/><rect width="${W}" height="${H}" fill="url(#p)"/>
  ${board("a")}${board("b")}`;
}

// The logo's cube, from the 32 by 32 mark every page uses.
const cube = (x, y, size) => `<g transform="translate(${x} ${y}) scale(${size / 32})"><path d="M16 1.03 29.06 8.66 16 16.08 2.96 8.66Z" fill="#e3d6fd"/><path d="M2.96 8.66 16 16.08V30.97L2.96 23.43Z" fill="#6d67fd"/><path d="M29.06 8.66 16 16.08V30.97L29.06 23.43Z" fill="#9751f8"/></g>`;

// A small arrow from a score to the board it belongs to.
const pointer = (side, y) => `<path fill="#cfc6f5" d="M${side === "a" ? `${W / 2 - 122} ${y}l13-9v18Z` : `${W / 2 + 122} ${y}l-13-9v18Z`}"/>`;

const tone = (x) => (Math.round(x * 1000) > 0 ? "#7dffa0" : Math.round(x * 1000) < 0 ? "#ff9cbd" : "#e6e0ff");

// `d` is a duel with its score, `art` maps a coin's address to its logo as WebP bytes.
// Without `live` the picture shows no score: a site keeps a link's picture for days, and an old score would mislead.
export async function duelCard(d, art, { live = false } = {}) {
  const lead = live ? ahead(d.score.a, d.score.b) : null;
  const mid = W / 2;
  const text = [
    cube(mid - 88, 34, 34),
    line("9box.run", mid - 46, 60, 28),
    line(nameOf(d.id), LEFT.a + BOARD / 2, 122, 36, { at: "middle", max: BOARD + 60 }),
    line(nameOf(d.vs), LEFT.b + BOARD / 2, 122, 36, { at: "middle", max: BOARD + 60 }),
    ...(live
      ? [
          line(points(d.score.a), mid, 268, 54, { at: "middle", fill: tone(d.score.a), max: 196 }),
          pointer("a", 249),
          line("against", mid, 316, 24, { at: "middle", bold: false, fill: "#cfc6f5" }),
          line(points(d.score.b), mid, 376, 54, { at: "middle", fill: tone(d.score.b), max: 196 }),
          pointer("b", 357),
          line(d.final ? "Final score" : "Score at", mid, 442, 22, { at: "middle", bold: false, fill: "#cfc6f5" }),
          line(d.final ? "after 24 hours" : when(d.now), mid, 472, 22, { at: "middle", bold: false, fill: "#cfc6f5", max: 216 }),
        ]
      : [
          line("vs", mid, 330, 92, { at: "middle" }),
          line("24 hours from", mid, 394, 24, { at: "middle", bold: false, fill: "#cfc6f5" }),
          line(when(d.at), mid, 426, 24, { at: "middle", bold: false, fill: "#cfc6f5", max: 216 }),
        ]),
    line(live ? "Nine coins each, 24 hours, no money. Make yours at 9box.run" : "Whose nine did better? Open the link for the score, or answer with yours.", mid, 602, 25, { at: "middle", bold: false, fill: "#efeaff", max: W - 120 }),
  ].join("");
  const mask = Buffer.from(`<svg width="${TILE}" height="${TILE}"><rect width="${TILE}" height="${TILE}" rx="30" fill="#fff"/></svg>`);
  const tiles = await Promise.all(
    ["a", "b"].flatMap((k) =>
      d[k].map(async (c, i) => {
        const at = spot(i);
        const place = { left: LEFT[k] + at.x, top: TOP + at.y };
        const bytes = art.get(c.token);
        if (bytes) return { input: await sharp(bytes).resize(TILE, TILE, { fit: "cover" }).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png().toBuffer(), ...place };
        const letter = line([...drawable(c.symbol)][0] || "?", TILE / 2, 74, 50, { at: "middle" });
        return { input: Buffer.from(`<svg width="${TILE}" height="${TILE}" xmlns="http://www.w3.org/2000/svg"><rect width="${TILE}" height="${TILE}" rx="30" fill="#6a50e8"/>${letter}</svg>`), ...place };
      }),
    ),
  );
  return sharp(Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${background({ glow: lead })}${text}</svg>`))
    .composite(tiles)
    .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
    .toBuffer();
}
