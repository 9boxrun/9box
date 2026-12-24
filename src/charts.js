// Two chart forms, both one series: an area line for a price over time, columns for amounts per
// period. Each has a hover and keyboard readout and a table with the same numbers.
import { h } from "./util.js";

const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

// Round tick values that cover the range.
function ticks(lo, hi, n = 4, least = 0) {
  const raw = (hi - lo || Math.abs(hi) || 1) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(least, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw));
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return out;
}

// box: container. opts: {kind, data: [{y, ...}], label, x(d), y(v), rows(d) -> [[value, name]], height, names: [x, y],
// whole: only whole numbers on the axis, empty: what to say when every value is zero}
export function chart(box, opts) {
  let st = box._chart;
  if (!st) {
    st = box._chart = { open: false, at: null };
    box.classList.add("chart");
    st.plot = h("div.plot", { tabindex: "0", role: "img" });
    st.tip = h("div.tip", { hidden: true });
    st.body = h("tbody");
    st.head = h("tr");
    st.table = h("details.tv", {}, h("summary", { text: "Table" }), h("div.tvs", {}, h("table", {}, h("thead", {}, st.head), st.body)));
    st.table.addEventListener("toggle", () => fill(st));
    box.replaceChildren(st.plot, st.tip, st.table);
    new ResizeObserver(() => draw(st)).observe(st.plot);
    const move = (e) => {
      const r = st.plot.getBoundingClientRect();
      pick(st, st.nearest?.(e.clientX - r.left));
    };
    st.plot.addEventListener("pointermove", move);
    st.plot.addEventListener("pointerdown", move);
    st.plot.addEventListener("pointerleave", () => pick(st, null));
    st.plot.addEventListener("blur", () => pick(st, null));
    st.plot.addEventListener("focus", () => st.plot.matches(":focus-visible") && pick(st, st.o.data.length - 1));
    st.plot.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!d) return;
      e.preventDefault();
      pick(st, Math.max(0, Math.min(st.o.data.length - 1, (st.at ?? st.o.data.length - 1) + d)));
    });
  }
  st.o = opts;
  st.plot.setAttribute("aria-label", opts.label);
  draw(st);
  fill(st);
}

function fill(st) {
  if (!st.table.open) return;
  const o = st.o;
  const names = o.rows(o.data[0] || {}).map((r) => r[1]);
  st.head.replaceChildren(...[o.names?.[0] || "Time", ...names].map((t) => h("th", { text: t })));
  st.body.replaceChildren(...[...o.data].reverse().map((d) => h("tr", {}, h("td", { text: o.x(d) }), ...o.rows(d).map((r) => h("td", { text: r[0] })))));
}

function draw(st) {
  const { o, plot } = st;
  const W = plot.clientWidth;
  const H = o.height || 200;
  st.marks = [];
  st.geo = null;
  if (!W) return;
  const none = !o.data.some((d) => d.y > 0);
  st.table.hidden = none;
  if (none) plot.style.minHeight = "";
  if (none) return plot.replaceChildren(h("p.none", { text: o.empty || "No data yet." }));
  const ys = o.data.map((d) => d.y);
  const col = o.kind === "columns";
  // Both forms start at zero, so a small move looks small.
  const lo = 0;
  let hi = Math.max(...ys) * (col ? 1 : 1.06);
  const tk = ticks(lo, hi, H < 140 ? 2 : 4, o.whole ? 1 : 0);
  if (col) hi = Math.max(hi, tk.at(-1));
  const labels = tk.map((v) => o.y(v));
  const L = Math.max(...labels.map((t) => t.length)) * 6.8 + 12;
  const R = 8;
  const T = 10;
  const B = 24;
  const n = o.data.length;
  const pw = W - L - R;
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const X = col ? (i) => L + (pw / n) * (i + 0.5) : (i) => L + (n === 1 ? pw / 2 : (pw / (n - 1)) * i);
  const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
  tk.forEach((v, i) => {
    svg.append(s("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: "grid" }));
    const t = s("text", { x: L - 8, y: Y(v) + 4, "text-anchor": "end", class: "ax" });
    t.textContent = labels[i];
    svg.append(t);
  });
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 92))));
  for (let i = 0; i < n; i += every) {
    const x = X(i);
    if (x > W - R - 24 && i) break;
    const t = s("text", { x: Math.max(L, x), y: H - 6, "text-anchor": i === 0 ? "start" : "middle", class: "ax" });
    t.textContent = (o.xTick || o.x)(o.data[i]);
    svg.append(t);
  }
  if (col) {
    const bw = Math.max(2, Math.min(24, pw / n - 2));
    o.data.forEach((d, i) => {
      const y = Y(d.y);
      const base = Y(0);
      const r = Math.min(4, bw / 2, base - y);
      const x = X(i) - bw / 2;
      const p = s("path", { class: "col", d: d.y > 0 ? `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${base}Z` : "" });
      st.marks.push(p);
      svg.append(p);
    });
  } else {
    const pts = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
    svg.append(s("path", { class: "area", d: `M${X(0)},${H - B}L${pts.join("L")}L${X(n - 1)},${H - B}Z` }), s("polyline", { class: "line", points: pts.join(" ") }));
    st.hair = s("line", { class: "hair", y1: T, y2: H - B, visibility: "hidden" });
    svg.append(st.hair, (st.dot = s("circle", { class: "dot", r: 5, cx: X(n - 1), cy: Y(ys[n - 1]) })));
  }
  plot.replaceChildren(svg);
  plot.style.minHeight = `${H}px`;
  st.geo = { X, Y, W, n };
  st.nearest = (px) => Math.max(0, Math.min(n - 1, col ? Math.floor((px - L) / (pw / n)) : Math.round((px - L) / (pw / Math.max(1, n - 1)))));
  if (st.at != null) pick(st, Math.min(st.at, n - 1));
}

function pick(st, i) {
  st.at = i ?? null;
  const { o, geo } = st;
  if (!geo) return;
  const d = i == null ? null : o.data[i];
  st.tip.hidden = !d;
  st.marks?.forEach((m, k) => m.classList.toggle("on", k === i));
  if (o.kind !== "columns") {
    const k = d ? i : geo.n - 1;
    st.dot.setAttribute("cx", geo.X(k));
    st.dot.setAttribute("cy", geo.Y(o.data[k].y));
    st.hair.setAttribute("x1", geo.X(k));
    st.hair.setAttribute("x2", geo.X(k));
    st.hair.setAttribute("visibility", d ? "visible" : "hidden");
  }
  if (!d) return;
  st.tip.replaceChildren(h("small", { text: o.x(d) }), ...o.rows(d).map(([v, name]) => h("div", {}, h("b", { text: v }), h("span", { text: name }))));
  const w = st.tip.offsetWidth;
  st.tip.style.left = `${Math.max(0, Math.min(geo.W - w, geo.X(i) - w / 2))}px`;
}
