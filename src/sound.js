// Every sound is made with Web Audio; there are no audio files. The music is in jazz.js. Browsers keep a page silent
// until the visitor first clicks, taps or presses a key, so sounds before that are dropped.
import { jazz } from "./jazz.js";

const KEY = "nb_sound";
const read = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};
let on = read();
let ctx = null;
let out = null;
let room = null;
let hiss = null;
let hush = null; // stops the music

// Nine notes, one per box: C major pentatonic from C4.
const NINE = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99];

function start() {
  if (!on || ctx) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  ctx = new Ctx({ latencyHint: "interactive" });
  const squeeze = ctx.createDynamicsCompressor();
  out = ctx.createGain();
  out.gain.value = 0.6;
  out.connect(squeeze).connect(ctx.destination);
  // A short synthetic room, so the notes ring a little.
  const n = ctx.sampleRate * 1.4;
  const wave = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = wave.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.2;
  }
  room = ctx.createConvolver();
  room.buffer = wave;
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  room.connect(wet).connect(out);
  hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = hiss.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

function tone(f, { at = 0, len = 0.1, gain = 0.05, type = "sine", to = f, pan = 0, ring = true } = {}) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const p = ctx.createStereoPanner();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  p.pan.value = pan;
  o.connect(g).connect(p).connect(out);
  if (ring) p.connect(room);
  o.start(t);
  o.stop(t + len + 0.02);
}

function sweep(from, to, { at = 0, len = 0.4, gain = 0.05, q = 1.4, pan = 0, panTo = pan } = {}) {
  const t = ctx.currentTime + at;
  const s = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  const p = ctx.createStereoPanner();
  s.buffer = hiss;
  s.loop = true;
  f.type = "bandpass";
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + len * 0.55);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  p.pan.setValueAtTime(pan, t);
  p.pan.linearRampToValueAtTime(panTo, t + len);
  s.connect(f).connect(g).connect(p).connect(out);
  s.start(t);
  s.stop(t + len + 0.02);
}

const SOUNDS = {
  hover: () => tone(1975, { len: 0.035, gain: 0.011, ring: false }),
  tap: () => {
    sweep(3200, 1800, { len: 0.03, gain: 0.06, q: 0.8 });
    tone(740, { len: 0.075, gain: 0.05, type: "triangle", to: 620, ring: false });
  },
  key: () => tone(1320 + Math.random() * 220, { len: 0.022, gain: 0.02, type: "square", ring: false }),
  // Lamps coming on across the wall, and going off again.
  cover: () => {
    sweep(180, 4600, { len: 0.46, gain: 0.075, pan: -0.5, panTo: 0.5 });
    tone(65, { len: 0.42, gain: 0.12, to: 98, ring: false });
    NINE.forEach((f, i) => tone(f * 2, { at: i * 0.045, len: 0.16, gain: 0.02, pan: i / 4 - 1 }));
  },
  uncover: () => {
    sweep(4200, 240, { len: 0.55, gain: 0.055, pan: 0.5, panTo: -0.5 });
    [130.81, 261.63, 392, 493.88, 587.33].forEach((f, i) => tone(f, { at: i * 0.022, len: 1.1, gain: 0.034, type: i ? "sine" : "triangle", pan: i / 4 - 0.5 }));
  },
  // Between the app's screens: short, with a note of its own for each.
  screen: (i = 0) => {
    sweep(420, 3600, { len: 0.2, gain: 0.05 });
    tone(NINE[(i * 2) % 9], { len: 0.34, gain: 0.05, type: "triangle" });
    tone(NINE[(i * 2 + 2) % 9] * 2, { at: 0.06, len: 0.4, gain: 0.026 });
  },
  land: (i = 0) => {
    tone(150 - i * 8, { len: 0.2, gain: 0.24, to: 48, ring: false });
    sweep(1400, 300, { len: 0.09, gain: 0.07 });
    tone([392, 493.88, 587.33][i], { len: 0.7, gain: 0.045 });
  },
  ok: () => [659.25, 987.77, 1318.51].forEach((f, i) => tone(f, { at: i * 0.075, len: 0.5, gain: 0.045 })),
  bad: () => [233.08, 174.61].forEach((f, i) => tone(f, { at: i * 0.11, len: 0.24, gain: 0.06, type: "triangle" })),
  nine: () => NINE.forEach((f, i) => tone(f, { at: i * 0.06, len: 0.5, gain: 0.04, pan: (i % 3) - 1 })),
};

let quiet = 0;
export function play(name, arg) {
  if (!on || !ctx || ctx.state !== "running") return;
  const now = performance.now();
  if (name === "hover") {
    if (now < quiet) return;
    quiet = now + 60;
  }
  SOUNDS[name](arg);
}

// Tries to start sound without a click. It works only when the visitor came from another page here.
export function wake() {
  start();
  if (on && ctx && !hush) hush = jazz(ctx, out, 0.3);
  if (ctx?.state === "suspended") ctx.resume().catch(() => {});
}

for (const e of ["pointerdown", "keydown", "touchend"]) addEventListener(e, wake, { capture: true, passive: true });
document.addEventListener("visibilitychange", () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend();
  else if (on) ctx.resume().catch(() => {});
});

// Clicks and hovers of anything that can be pressed.
const PRESS = "a[href],button,summary,[role=option],label.up";
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(PRESS);
  if (b && !b.disabled && !b.matches("[data-sound]")) play("tap");
}, true);
let over = null;
document.addEventListener("pointerover", (e) => {
  if (e.pointerType !== "mouse") return;
  const b = e.target.closest?.(PRESS) || null;
  if (b && b !== over) play("hover");
  over = b;
}, { passive: true });

const buttons = document.querySelectorAll("[data-sound]");
function show() {
  for (const b of buttons) {
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Sound is on" : "Sound is off";
  }
}
for (const b of buttons) {
  b.addEventListener("click", () => {
    on = !on;
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {}
    show();
    if (!on) {
      hush?.();
      hush = null;
    }
    if (on) {
      wake();
      setTimeout(() => play("ok"), 60);
    }
  });
}
show();
