// Transitions made of lamps. A wall of them comes on over the page in a pattern, the page changes
// underneath, and they go off again. The site's menu, the app's screens, the way from one page to
// the next and the opening all use this one curtain.
import { paintCube } from "./cube.js";
import { play, wake } from "./sound.js";

const still = matchMedia("(prefers-reduced-motion:reduce)");
const root = document.documentElement;
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (v) => 1 - (1 - v) ** 3;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// When each lamp turns: 0 first, 1 last. x and y run from 0 to 1, `o` is where the visitor pressed.
const PATTERNS = {
  ring: (x, y, o) => Math.hypot((x - o.x) * o.wide, y - o.y),
  doors: (x, y) => 1 - Math.abs(x - 0.5) * 2 + y * 0.12,
  rain: (x, y, o, col) => y * 0.75 + col * 0.5,
  spiral: (x, y, o) => ((Math.atan2(y - 0.5, (x - 0.5) * o.wide) / Math.PI + 1) / 2) * 0.75 + Math.hypot((x - 0.5) * o.wide, y - 0.5) * 0.4,
  scan: (x, y) => x * 0.8 + y * 0.35,
};

let box, back, lamps, label, text, g, b, paint;
let W = 0, H = 0, pitch = 12;
let seeds, order;
let point = { x: 0.5, y: 0.45, at: 0 };
addEventListener("pointerdown", (e) => (point = { x: e.clientX / innerWidth, y: e.clientY / innerHeight, at: performance.now() }), { capture: true, passive: true });
const origin = () => (performance.now() - point.at < 1500 ? point : { x: 0.5, y: 0.45 });

function build() {
  if (!box) {
    box = document.createElement("div");
    box.className = "fx";
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = '<canvas class="fx-b"></canvas><canvas class="led-p"></canvas><p class="fx-l"><span></span><i class="curs"></i></p>';
    [back, lamps, label] = box.children;
    text = label.firstChild;
    g = lamps.getContext("2d");
    b = back.getContext("2d");
    paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    document.body.append(box);
  }
  const w = innerWidth;
  const h = innerHeight;
  pitch = w < 720 ? 9 : w > 1700 ? 15 : 12;
  W = Math.ceil(w / pitch);
  H = Math.ceil(h / pitch);
  for (const c of [back, lamps, paint.canvas]) {
    c.width = W;
    c.height = H;
    if (c !== paint.canvas) Object.assign(c.style, { width: `${W * pitch}px`, height: `${H * pitch}px` });
  }
  box.style.setProperty("--pitch", `${pitch}px`);
  seeds = Float32Array.from({ length: W * H }, Math.random);
  label.style.top = `${(H * 0.45 + edge() * 1.45) * pitch}px`;
}
const edge = () => Math.min(W * 0.2, H * 0.18);

function plan(pattern, o) {
  const f = PATTERNS[pattern];
  const at = { ...o, wide: W / H };
  const cols = Array.from({ length: W }, Math.random);
  order = new Float32Array(W * H);
  let lo = Infinity;
  let hi = -Infinity;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const v = f(x / W, y / H, at, cols[x]) + seeds[i] * 0.16;
    order[i] = v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (let i = 0; i < order.length; i++) order[i] = (order[i] - lo) / (hi - lo);
}

// What the wall shows when every lamp is on: indigo, with the cube at `k` (null leaves it out).
function wall(k) {
  const c = paint;
  c.globalAlpha = 1;
  const sky = c.createLinearGradient(0, 0, W * 0.5, H);
  sky.addColorStop(0, "#2b0d8a");
  sky.addColorStop(0.55, "#1a0759");
  sky.addColorStop(1, "#2a12a8");
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);
  if (k) {
    const e = edge();
    const halo = c.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, e * 2.6);
    halo.addColorStop(0, "rgba(120,70,255,.55)");
    halo.addColorStop(1, "rgba(120,70,255,0)");
    c.fillStyle = halo;
    c.fillRect(0, 0, W, H);
    paintCube(c, W / 2, H * 0.45, e, k);
  }
  return c.getImageData(0, 0, W, H).data;
}

// One frame. `lit(i)` says how far lamp i is on, from 0 to 1.
function frame(k, lit, now, spark = 0.85) {
  const from = wall(k);
  const top = g.createImageData(W, H);
  const low = b.createImageData(W, H);
  for (let i = 0, p = 0; i < order.length; i++, p += 4) {
    const a = lit(i);
    if (a <= 0) continue;
    const flash = 4 * a * (1 - a) * spark;
    const shine = 0.84 + 0.16 * Math.sin(now * 0.005 + seeds[i] * 40);
    for (let c = 0; c < 3; c++) {
      const v = from[p + c] * shine;
      top.data[p + c] = v + ([238, 228, 255][c] - v) * flash;
      low.data[p + c] = [9, 4, 34][c] + v * 0.34;
    }
    top.data[p + 3] = 255 * Math.min(1, a * 1.5);
    low.data[p + 3] = 255 * Math.min(1, a * 1.25);
  }
  g.putImageData(top, 0, 0);
  b.putImageData(low, 0, 0);
}

let run = 0;
// Calls draw(0..1) until `ms` have passed. A timer ends it too, because hidden tabs get no frames.
function tween(ms, draw) {
  const me = ++run;
  return new Promise((done) => {
    const t0 = performance.now();
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      if (me === run) draw(1, performance.now());
      done();
    };
    const step = (now) => {
      if (over) return;
      if (me !== run) return end();
      const p = clamp((now - t0) / ms);
      if (p >= 1) return end();
      draw(p, now);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    setTimeout(end, ms + 150);
  });
}

const SOFT = 0.22; // how much of the wall is turning at any moment
const front = (i, p) => clamp((p * (1 + SOFT) - order[i]) / SOFT);

async function cover({ ms = 460, pattern = "ring", name = "", cube = true, from = origin() } = {}) {
  build();
  plan(pattern, from);
  box.classList.toggle("quick", !cube);
  box.classList.add("on");
  text.textContent = "";
  label.style.opacity = name ? 1 : 0;
  await tween(ms, (p, now) => {
    const k = (d) => ease(clamp((p - d) / (1 - d)));
    frame(cube ? [k(0.15), k(0.28), k(0.4)] : null, (i) => front(i, p), now);
    if (name) text.textContent = name.slice(0, Math.ceil(name.length * clamp((p - 0.3) / 0.6)));
  });
}

async function uncover({ ms = 600, pattern = "ring", cube = true, from = origin() } = {}) {
  plan(pattern, from);
  label.style.opacity = 0;
  await tween(ms, (p, now) => {
    const k = 1 - clamp(p * 1.5) ** 2;
    frame(cube ? [k, k, k] : null, (i) => 1 - front(i, p), now);
  });
  clear();
}

export function clear() {
  run++;
  root.classList.remove("hold");
  box?.classList.remove("on");
}

// Between the site's sections: cover, change, uncover.
export async function change(name, pattern, act) {
  if (still.matches || document.hidden) return act();
  const from = origin();
  play("cover");
  await cover({ name, pattern, from });
  await act();
  await wait(110);
  play("uncover");
  await uncover({ pattern, from: { x: 1 - from.x, y: 1 - from.y } });
}

// Between the app's screens: a quick wave from the pressed button, under the header.
let queue = Promise.resolve();
export function flip(act, note = 0) {
  if (still.matches || document.hidden) return Promise.resolve(act());
  const from = origin();
  play("screen", note);
  return new Promise((shown) => {
    queue = queue.then(async () => {
      await cover({ ms: 210, cube: false, from });
      await act();
      shown();
      await uncover({ ms: 380, cube: false, from });
    }).catch(clear);
  });
}

// The opening: lamps flicker on, the cube's faces land one by one, the name is typed.
export async function opening(name) {
  if (still.matches) return clear();
  build();
  plan("ring", { x: 0.5, y: 0.45 });
  box.classList.remove("quick");
  box.classList.add("on");
  root.classList.remove("hold");
  label.style.opacity = 1;
  let skip;
  const skipped = new Promise((r) => (skip = r));
  const key = (e) => (e.type === "click" || e.key === "Escape" || e.key === "Enter" || e.key === " ") && skip();
  box.addEventListener("click", key);
  addEventListener("keydown", key);
  const FACE = [0.24, 0.35, 0.46];
  const landed = [false, false, false];
  const shown = tween(2150, (p, now) => {
    const power = clamp(p / 0.4);
    const k = FACE.map((d) => {
      const v = clamp((p - d) / 0.15);
      return v >= 1 ? 1 : 1 - (1 - v) ** 4;
    });
    k.forEach((v, i) => {
      if (v < 0.97 || landed[i]) return;
      landed[i] = true;
      play("land", i);
    });
    frame(k, (i) => {
      const on = clamp((power * 1.25 - seeds[i]) / 0.25);
      return 0.02 + on * (power < 1 ? 0.7 + 0.3 * Math.sin(now * 0.006 * (0.4 + seeds[i]) + seeds[i] * 50) ** 2 : 1);
    }, now, 0.3);
    const n = Math.floor(name.length * clamp((p - 0.58) / 0.24));
    if (n !== text.textContent.length) {
      text.textContent = name.slice(0, n);
      play("key");
    }
    // The wall starts dark, so the page stays hidden behind it from the first frame.
    b.globalCompositeOperation = "destination-over";
    b.fillStyle = "#090422";
    b.fillRect(0, 0, W, H);
    b.globalCompositeOperation = "source-over";
  });
  await Promise.race([shown, skipped]);
  removeEventListener("keydown", key);
  box.removeEventListener("click", key);
  await wait(30);
  play("uncover");
  return { reveal: () => uncover({ ms: 760, from: { x: 0.5, y: 0.45 } }) };
}

// ---------- from one page to another ----------
const NAMES = { "/": "home", "/app": "terminal", "/docs": "docs" };
const flag = {
  take() {
    try {
      const v = JSON.parse(sessionStorage.getItem("nb_fx"));
      sessionStorage.removeItem("nb_fx");
      return v && Date.now() - v.t < 15_000 ? v : null;
    } catch {
      return null;
    }
  },
  put(v) {
    try {
      sessionStorage.setItem("nb_fx", JSON.stringify({ ...v, t: Date.now() }));
    } catch {}
  },
};
const plain = (p) => p.replace(/\/+$/, "") || "/";
const inside = (a) => a && a.origin === location.origin && !a.target && !a.hasAttribute("download") && NAMES[plain(a.pathname)] && plain(a.pathname) !== plain(location.pathname);

const fetched = new Set();
document.addEventListener("pointerover", (e) => {
  const a = e.target.closest?.("a[href]");
  if (!inside(a) || fetched.has(a.pathname)) return;
  fetched.add(a.pathname);
  document.head.append(Object.assign(document.createElement("link"), { rel: "prefetch", href: a.pathname }));
}, { passive: true });

document.addEventListener("click", async (e) => {
  const a = e.target.closest?.("a[href]");
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !inside(a) || still.matches) return;
  e.preventDefault();
  const from = origin();
  play("cover");
  await cover({ name: NAMES[plain(a.pathname)], pattern: "scan", from });
  flag.put({ x: from.x, y: from.y, name: NAMES[plain(a.pathname)] });
  location.href = a.href;
});
// Coming back with the browser's back button can restore a page that was left while covered.
addEventListener("pageshow", (e) => e.persisted && clear());

// Whether this page was reached through a covered link. If so the wall is put back as it was left,
// and `reveal` takes it off once the page is ready.
export function arrive() {
  const v = flag.take();
  if (!v || still.matches) return null;
  build();
  plan("scan", v);
  box.classList.add("on");
  text.textContent = v.name;
  label.style.opacity = 1;
  frame([1, 1, 1], () => 1, performance.now());
  root.classList.remove("hold");
  wake();
  return {
    reveal: async () => {
      await wait(120);
      play("uncover");
      await uncover({ pattern: "scan", from: v });
    },
  };
}
