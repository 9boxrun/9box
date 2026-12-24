// Faint snow and ice crystals that fall behind the text. One canvas for the whole window: each
// crystal is drawn once and then only turned, so a frame is a few dozen small images.
import { festive } from "./season.js";

const still = matchMedia("(prefers-reduced-motion:reduce)");
const SIDE = 96;

// A crystal: one arm with random twigs, mirrored and repeated six times.
function crystal() {
  const c = document.createElement("canvas");
  c.width = c.height = SIDE * 2;
  const g = c.getContext("2d");
  g.scale(2, 2);
  g.translate(SIDE / 2, SIDE / 2);
  g.lineCap = "round";
  const R = SIDE * 0.42;
  const ink = g.createRadialGradient(0, 0, 0, 0, 0, R);
  ink.addColorStop(0, "#ffffff");
  ink.addColorStop(0.55, "#d9d2ff");
  ink.addColorStop(1, "#a99bff");
  g.strokeStyle = ink;
  g.shadowColor = "rgba(150,140,255,.9)";
  g.shadowBlur = 5;
  const twigs = Array.from({ length: 3 + Math.floor(Math.random() * 2) }, (_, i) => ({ at: 0.3 + i * 0.17 + Math.random() * 0.06, len: (0.34 - i * 0.055) * (0.7 + Math.random() * 0.5) }));
  const plate = 0.1 + Math.random() * 0.1;
  for (let a = 0; a < 6; a++) {
    g.save();
    g.rotate((a * Math.PI) / 3);
    g.lineWidth = 1.7;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -R);
    g.stroke();
    g.lineWidth = 1.2;
    for (const t of twigs) {
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(0, -R * t.at);
        g.lineTo(s * R * t.len * 0.866, -R * (t.at + t.len * 0.5));
        g.stroke();
      }
    }
    // the hexagon in the middle
    for (const r of [plate, plate * 1.9]) {
      g.beginPath();
      g.moveTo(-R * r * 0.5, -R * r * 0.866);
      g.lineTo(R * r * 0.5, -R * r * 0.866);
      g.stroke();
    }
    g.restore();
  }
  return c;
}

function snow() {
  const canvas = document.createElement("canvas");
  canvas.className = "snow";
  canvas.setAttribute("aria-hidden", "true");
  // The app and the docs have one background for the whole page; the site has one per section.
  const bg = document.querySelector("body > .bg");
  if (bg) {
    bg.after(canvas);
    canvas.style.zIndex = -1;
  } else document.body.prepend(canvas);
  const g = canvas.getContext("2d");
  const shapes = Array.from({ length: 5 }, crystal);
  let W = 0;
  let H = 0;
  let ratio = 1;
  let flakes = [];
  let raf = 0;
  let last = 0;
  let top = scrollY;

  const make = (big) => {
    const near = Math.random(); // 0 far away, 1 close
    return {
      big, near,
      x: Math.random() * W,
      y: Math.random() * H,
      size: big ? 20 + near * 34 : 0.7 + near * 1.5,
      fall: big ? 10 + near * 16 : 14 + near * 26,
      sway: 8 + Math.random() * 22,
      pace: 0.15 + Math.random() * 0.35,
      phase: Math.random() * 6.3,
      turn: (Math.random() - 0.5) * 0.35,
      flip: 0.25 + Math.random() * 0.5,
      light: big ? 0.34 + near * 0.3 : 0.26 + near * 0.4,
      shape: shapes[Math.floor(Math.random() * shapes.length)],
    };
  };

  function size() {
    const w = innerWidth;
    const h = innerHeight;
    if (w === W && Math.abs(h - H) < 120) return; // a phone's address bar coming and going
    W = w;
    H = h;
    ratio = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
    const area = W * H;
    flakes = [
      ...Array.from({ length: Math.round(Math.min(64, Math.max(20, area / 21_000))) }, () => make(false)),
      ...Array.from({ length: Math.round(Math.min(18, Math.max(6, area / 80_000))) }, () => make(true)),
    ];
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < 32) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    const scrolled = scrollY - top; // near flakes move with the page, far ones hardly
    top = scrollY;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.fall * dt - scrolled * (0.1 + f.near * 0.35);
      const m = f.size + 6;
      if (f.y > H + m || f.y < -m * 6) {
        f.y = f.y > H ? -m : H + m;
        f.x = Math.random() * W;
      }
      const x = f.x + Math.sin(t * f.pace + f.phase) * f.sway;
      if (f.big) {
        const face = Math.cos(t * f.flip + f.phase); // turning towards you and away
        g.globalAlpha = f.light * (0.45 + 0.55 * Math.abs(face) ** 3);
        g.save();
        g.translate(x, f.y);
        g.rotate(f.phase + t * f.turn);
        g.scale(Math.max(0.12, Math.abs(face)), 1);
        g.drawImage(f.shape, -f.size / 2, -f.size / 2, f.size, f.size);
        g.restore();
      } else {
        g.globalAlpha = f.light;
        g.fillStyle = "#e6e1ff";
        g.beginPath();
        g.arc(x, f.y, f.size, 0, 7);
        g.fill();
      }
    }
  }

  const run = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    canvas.hidden = still.matches;
    if (still.matches || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  size();
  addEventListener("resize", size, { passive: true });
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", run);
  run();
}

if (festive()) snow();
