// An LED wall: the brand's cubes drawn at one pixel per lamp, then enlarged. The sharp copy is
// masked into square lamps by CSS and a smooth copy under it is the glow, so a frame costs two
// small canvases however large the wall is.
import { paintCube } from "./cube.js";
import { festive } from "./season.js";

const still = matchMedia("(prefers-reduced-motion:reduce)");

// Where the cubes hang: the vertex all three faces share, as a part of the wall, and how far it drifts.
const WIDE = [
  { x: 0.085, y: 0.22, size: 1, drift: 1.5, phase: 0, depth: 1 },
  { x: 0.015, y: 0.86, size: 0.95, drift: 1.2, phase: 2.1, depth: 0.6 },
  { x: 0.965, y: 0.36, size: 1, drift: 1.6, phase: 4, depth: 1.2 },
  { x: 0.835, y: 1, size: 0.95, drift: 1.1, phase: 5.2, depth: 0.7 },
];
const TALL = [
  { x: 0.08, y: 0.2, size: 1, drift: 1.4, phase: 0, depth: 1 },
  { x: 0.02, y: 0.88, size: 0.9, drift: 1.1, phase: 2.1, depth: 0.6 },
  { x: 0.97, y: 0.24, size: 1, drift: 1.5, phase: 4, depth: 1.2 },
  { x: 0.88, y: 0.95, size: 0.95, drift: 1, phase: 5.2, depth: 0.7 },
];

export function ledWall(host) {
  const wall = document.createElement("div");
  wall.className = "led";
  wall.setAttribute("aria-hidden", "true");
  const glow = wall.appendChild(document.createElement("canvas"));
  const lamps = wall.appendChild(document.createElement("canvas"));
  glow.className = "led-g";
  lamps.className = "led-p";
  host.prepend(wall);
  const g = lamps.getContext("2d");
  const s = glow.getContext("2d");
  let W = 0;
  let H = 0;
  let cubes = WIDE;
  let edge = 20;
  let raf = 0;
  let seen = true;
  let last = 0;
  let born = 0;
  const at = { x: -99, y: -99, on: 0, want: 0, tx: 0, ty: 0, px: 0, py: 0 };
  const sparks = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * 6.3, v: 0.5 + Math.random() * 1.6 }));

  // At Christmas single lamps drift down the wall like snow.
  const drift = festive() ? Array.from({ length: 46 }, () => ({ x: Math.random(), y: Math.random(), v: 0.022 + Math.random() * 0.04, p: Math.random() * 6.3, a: 0.16 + Math.random() * 0.4 })) : [];

  function size() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    const narrow = w < 720;
    const pitch = narrow ? 7 : w > 1700 ? 12 : 10;
    W = Math.ceil(w / pitch);
    H = Math.ceil(h / pitch);
    for (const c of [glow, lamps]) {
      c.width = W;
      c.height = H;
      c.style.width = `${W * pitch}px`;
      c.style.height = `${H * pitch}px`;
    }
    wall.style.setProperty("--pitch", `${pitch}px`);
    cubes = narrow ? TALL : WIDE;
    edge = (narrow ? w * 0.23 : Math.min(w * 0.15, h * 0.3)) / pitch;
    wake(true);
  }

  function draw(now) {
    const t = still.matches ? 0 : now / 1000;
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    // The wall at rest: indigo, bluer towards the lower left.
    const base = g.createLinearGradient(0, 0, W * 0.4, H);
    base.addColorStop(0, "#13073a");
    base.addColorStop(0.55, "#10062f");
    base.addColorStop(1, "#160a5c");
    g.fillStyle = base;
    g.fillRect(0, 0, W, H);

    at.on += (at.want - at.on) * 0.08;
    at.px += (at.tx - at.px) * 0.06;
    at.py += (at.ty - at.py) * 0.06;
    for (const c of cubes) {
      const dy = Math.sin(t * 0.55 + c.phase) * c.drift;
      const x = c.x * W - at.px * c.depth * 2.4;
      const y = c.y * H + dy - at.py * c.depth * 1.6;
      const e = edge * c.size;
      g.globalCompositeOperation = "lighter";
      const halo = g.createRadialGradient(x, y, 0, x, y, e * 1.9);
      halo.addColorStop(0, "rgba(84,40,220,.34)");
      halo.addColorStop(1, "rgba(84,40,220,0)");
      g.fillStyle = halo;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = "source-over";
      paintCube(g, x, y, e);
    }

    g.globalCompositeOperation = "lighter";
    if (!still.matches) {
      // A band of light that crosses the wall, and single lamps that flicker.
      const p = ((t * 0.09) % 1.5) * (W + H) - (W + H) * 0.2;
      const band = g.createLinearGradient(p - 16, 0, p + 16, 12);
      band.addColorStop(0, "rgba(150,120,255,0)");
      band.addColorStop(0.5, "rgba(150,120,255,.16)");
      band.addColorStop(1, "rgba(150,120,255,0)");
      g.fillStyle = band;
      g.fillRect(0, 0, W, H);
      for (const k of sparks) {
        const a = Math.max(0, Math.sin(t * k.v + k.p)) ** 6 * 0.5;
        if (a < 0.02) continue;
        g.fillStyle = `rgba(160,130,255,${a})`;
        g.fillRect(Math.floor(k.x * W), Math.floor(k.y * H), 1, 1);
      }
      for (const f of drift) {
        const y = ((f.y + t * f.v) % 1.05) * H;
        const x = f.x * W + Math.sin(t * 0.5 + f.p) * 2;
        g.fillStyle = `rgba(214,206,255,${f.a})`;
        g.fillRect(Math.floor(x), Math.floor(y), 1, 1);
        g.fillStyle = `rgba(150,130,255,${f.a * 0.3})`;
        g.fillRect(Math.floor(x), Math.floor(y) - 1, 1, 1);
      }
      if (at.on > 0.01) {
        const near = g.createRadialGradient(at.x, at.y, 0, at.x, at.y, 11);
        near.addColorStop(0, `rgba(170,140,255,${0.5 * at.on})`);
        near.addColorStop(1, "rgba(120,80,255,0)");
        g.fillStyle = near;
        g.fillRect(0, 0, W, H);
      }
      // Lamps come on from the middle outwards when the wall first shows.
      const k = Math.min(1, (now - born) / 1600);
      if (k < 1) {
        const far = Math.hypot(W, H) * 0.62;
        const r = far * (1 - (1 - k) ** 3);
        const on = g.createRadialGradient(W / 2, H / 2, Math.max(0, r - 14), W / 2, H / 2, r + 1);
        on.addColorStop(0, "#000");
        on.addColorStop(1, "rgba(0,0,0,0)");
        g.globalCompositeOperation = "destination-in";
        g.fillStyle = on;
        g.fillRect(0, 0, W, H);
      }
    }
    s.globalCompositeOperation = "copy";
    s.drawImage(lamps, 0, 0);
  }

  function wake(once) {
    if (once && W) draw(performance.now());
    if (raf || still.matches || !seen || document.hidden) return;
    const step = (now) => {
      raf = 0;
      if (!seen || document.hidden) return;
      if (now - last > 31) {
        last = now;
        born ||= now;
        if (W) draw(now);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  new ResizeObserver(size).observe(host);
  new IntersectionObserver(([e]) => ((seen = e.isIntersecting), wake())).observe(host);
  document.addEventListener("visibilitychange", () => wake());
  host.addEventListener("pointermove", (e) => {
    const r = wall.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    Object.assign(at, { x: x * W, y: y * H, tx: x * 2 - 1, ty: y * 2 - 1, want: 1 });
  });
  host.addEventListener("pointerleave", () => Object.assign(at, { want: 0, tx: 0, ty: 0 }));
  // Replays the power-on, for when the opening curtain lifts.
  return { restart: () => ((born = 0), wake()) };
}

// A dot matrix sign: one lamp per pixel of a 5 by 7 letter.
const LETTERS = {
  P: "11110 10001 10001 11110 10000 10000 10000", O: "01110 10001 10001 10001 10001 10001 01110",
  N: "10001 11001 11001 10101 10011 10011 10001", S: "01111 10000 10000 01110 00001 00001 11110",
  A: "01110 10001 10001 11111 10001 10001 10001", I: "111 010 010 010 010 010 111", " ": "00 00 00 00 00 00 00",
};
export function ledSign(host) {
  const rows = Array.from({ length: 7 }, (_, y) => `0${[...host.dataset.sign].map((c) => LETTERS[c].split(" ")[y]).join("0")}0`);
  const cols = rows[0].length;
  host.style.setProperty("--cols", cols);
  const glow = host.appendChild(document.createElement("canvas"));
  const lamps = host.appendChild(document.createElement("canvas"));
  glow.className = "sign-g";
  lamps.className = "sign-p led-p";
  for (const c of [glow, lamps]) Object.assign(c, { width: cols, height: 9 });
  const g = lamps.getContext("2d");
  const s = glow.getContext("2d");
  let born = 0;
  let seen = true;
  let raf = 0;
  let last = 0;
  function draw(now) {
    const t = now - born;
    const reach = still.matches ? cols : (t / 900) * cols; // letters come on from left to right
    const shine = still.matches ? -99 : ((t / 3200) % 1.6) * (cols + 20) - 10;
    g.clearRect(0, 0, cols, 9);
    s.clearRect(0, 0, cols, 9);
    for (let y = 0; y < 9; y++) for (let x = 0; x < cols; x++) {
      const lit = rows[y - 1]?.[x] === "1" && x < reach;
      if (!lit) {
        g.fillStyle = "rgba(150,125,255,.13)";
        g.fillRect(x, y, 1, 1);
        continue;
      }
      const near = Math.max(0, 1 - Math.abs(x + y * 0.6 - shine) / 6);
      const fresh = Math.max(0, 1 - (reach - x) / 5);
      const w = Math.max(near, fresh);
      g.fillStyle = s.fillStyle = `rgb(${205 + 50 * w},${190 + 65 * w},255)`;
      g.fillRect(x, y, 1, 1);
      s.fillRect(x, y, 1, 1);
    }
  }
  function loop() {
    if (raf || !seen || document.hidden || still.matches) return;
    const step = (now) => {
      raf = 0;
      if (!seen || document.hidden) return;
      if (now - last > 40) draw((last = now));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  born = performance.now();
  draw(born);
  new IntersectionObserver(([e]) => ((seen = e.isIntersecting), loop())).observe(host);
  document.addEventListener("visibilitychange", loop);
  return { restart: () => (born = performance.now() + 250) };
}

for (const host of document.querySelectorAll("[data-led]")) {
  const wall = ledWall(host);
  const signs = [...host.querySelectorAll("[data-sign]")].map(ledSign);
  host.addEventListener("led:on", () => [wall, ...signs].forEach((w) => w.restart()));
}
