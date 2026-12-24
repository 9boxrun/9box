// Small helpers shared by the app's screens.
import { play } from "./sound.js";

// Builds an element. Text always goes in as text, never as HTML: coin names come from strangers.
export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name || "div");
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}

// Replaces what is in `node`, leaving out empty values.
export const fill = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));

export const $ = (id) => document.getElementById(id);
export const short = (a) => `${a.slice(0, 6)}...${a.slice(-4)}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function api(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    return { status: 0, ok: false, data: { error: "9box.run could not be reached. Check your connection." } };
  }
  let data = {};
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, ok: res.ok, data };
}

// ---------- numbers ----------
const SUB = "₀₁₂₃₄₅₆₇₈₉";
// 0.0000000939 becomes 0.0₇939: the small digit counts the zeros.
function tiny(v) {
  const e = Math.floor(Math.log10(v));
  const digits = Math.round(v / 10 ** (e - 2)).toString().slice(0, 3);
  const zeros = -e - 1;
  return zeros < 3 ? v.toPrecision(3) : `0.0${String(zeros).replace(/\d/g, (d) => SUB[d])}${digits}`;
}
export function num(v) {
  if (!Number.isFinite(v)) return "0";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  if (a >= 100) return Math.round(v).toLocaleString("en-US");
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return "0";
  return a < 0.001 ? tiny(v) : v.toFixed(a < 0.1 ? 4 : 3);
}
// An ETH amount in dollars, or in ETH while no price is available.
export const money = (eth, rate) => (rate ? `$${num(eth * rate)}` : `${num(eth)} ETH`);
export const pct = (x) => `${x >= 0 ? "+" : "-"}${Math.abs(x) >= 10 ? num(Math.abs(x) * 100) : (Math.abs(x) * 100).toFixed(1)}%`;
export const count = (n) => (n >= 1e5 ? num(n) : n.toLocaleString("en-US"));
export function usdMicro(micro, digits) {
  const v = (micro || 0) / 1e6;
  return `$${v.toFixed(digits ?? (Math.abs(v) >= 1 || v === 0 ? 2 : 4))}`;
}
export function age(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}
export const clock = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const dayClock = (t) => new Date(t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

// ---------- shared pieces ----------
export function delta(x, cls = "") {
  const up = x >= 0;
  return h(`span.chg.${up ? "up" : "down"}${cls && `.${cls}`}`, { text: `${up ? "▲" : "▼"} ${pct(Math.abs(x)).slice(1)}`, "aria-label": `${up ? "up" : "down"} ${pct(Math.abs(x)).slice(1)}` });
}

const hue = (s) => 232 + ([...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 60);
// A coin's logo. One that does not load is asked for again; only a coin that never had one shows its first letter.
export function logo(coin, size = 32) {
  const tile = () => h("span.logo", { style: `--h:${hue(coin.token || coin.symbol || "")};--z:${size}px`, "aria-hidden": "true", text: (coin.symbol || "?").slice(0, 1) });
  const src = typeof coin.logo === "string" ? coin.logo : coin.logo ? `/api/logo?token=${coin.token}` : null;
  if (!src) return tile();
  const img = h("img.logo", { src, alt: "", width: size, height: size, loading: "lazy", decoding: "async", style: `--z:${size}px` });
  let tries = 0;
  img.addEventListener("error", () => {
    if (!src.startsWith("/api/") || ++tries > 4) return img.replaceWith(tile());
    setTimeout(() => (img.src = `${src}&try=${tries}`), 2500 * tries);
  });
  return img;
}

// One of the page's own symbols.
export function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${id}`);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

export function spark(values, w = 84, ht = 26) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${ht}`);
  svg.setAttribute("class", "spark");
  svg.setAttribute("aria-hidden", "true");
  const v = values.length > 1 ? values : [values[0] || 0, values[0] || 0];
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * (w - 6) + 1).toFixed(1)},${(hi === lo ? ht / 2 : ht - 3 - ((y - lo) / (hi - lo)) * (ht - 6)).toFixed(1)}`);
  const line = document.createElementNS(ns, "polyline");
  line.setAttribute("points", pts.join(" "));
  const dot = document.createElementNS(ns, "circle");
  const [x, y] = pts.at(-1).split(",");
  dot.setAttribute("cx", x);
  dot.setAttribute("cy", y);
  dot.setAttribute("r", "2.4");
  svg.append(line, dot);
  return svg;
}

// On a narrow screen the chat sits below the numbers: this button goes there.
export const jump = (text) => h("button.btn.g.sm.jump", { type: "button", text, onclick: () => $("chatPanel").scrollIntoView({ behavior: "smooth" }) });

export function note(node, text, kind = "") {
  if (text && kind && node.textContent !== text) play(kind);
  node.textContent = text || "";
  node.className = `note ${kind}`;
}
