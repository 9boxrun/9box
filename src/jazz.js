// Coffee-shop jazz, played live with Web Audio: electric piano, upright bass, brushes and a
// vibraphone. Most of the year it improvises over its own changes. At Christmas it plays three old
// carols, all long in the public domain, arranged here. Every bar is a pure function of its number,
// so the tune picks up where it was when the visitor moves to another page here.
import { festive } from "./season.js";

const BPM = 78;
const BEAT = 60 / BPM;
export const BAR = 4 * BEAT;
const SWING = 0.64; // how late the off beat falls
const KEY = "nb_bar";

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
// Beat 2.5 is the off beat after beat 2 (counting from 0), pushed late by the swing.
const when = (b) => (Math.floor(b) + (b % 1 === 0.5 ? SWING : b % 1)) * BEAT;
const seeded = (n) => () => {
  n = (n + 0x6d2b79f5) | 0;
  let t = Math.imul(n ^ (n >>> 15), 1 | n);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// bass root, piano voicing, and the notes the vibraphone may use (pitch classes, landing notes first)
const C = {
  Dm9: [38, [53, 57, 60, 64], [5, 0, 4, 9, 2, 7]],
  G13: [43, [53, 57, 59, 64], [11, 5, 4, 9, 2, 7]],
  Cma9: [36, [52, 55, 59, 62], [4, 11, 2, 7, 9, 0]],
  A7b13: [45, [55, 58, 61, 65], [1, 7, 5, 10, 4, 9]],
  Fma9: [41, [57, 60, 64, 67], [9, 4, 7, 0, 2, 5]],
  Bb13: [46, [56, 60, 62, 67], [2, 8, 7, 0, 5, 10]],
  Em9: [40, [55, 59, 62, 66], [7, 2, 6, 11, 9, 4]],
  A7b9: [45, [55, 58, 61, 64], [1, 7, 10, 4, 9, 2]],
  Abma9: [44, [55, 58, 60, 63], [0, 7, 10, 3, 5, 8]],
  Dbma9: [37, [53, 56, 60, 63], [5, 0, 3, 8, 10, 1]],
  Gsus: [43, [53, 57, 60, 62], [0, 5, 9, 2, 4, 7]],
  // for the carols, voiced to stay out of the tune's way
  C69: [36, [52, 57, 62, 67], [4, 7, 9, 2, 0]],
  CoverE: [40, [55, 59, 60, 64], [4, 7, 11, 2, 0]],
  C13: [36, [52, 58, 62, 69], [4, 10, 9, 2, 7]],
  C9sus: [36, [53, 58, 62, 67], [5, 10, 2, 7, 0]],
  Am9: [45, [55, 59, 60, 64], [0, 7, 11, 4, 2]],
  F69: [41, [57, 60, 62, 67], [9, 2, 7, 0, 5]],
  Em7: [40, [55, 59, 62, 67], [7, 2, 11, 4, 9]],
  D9: [38, [54, 60, 64, 69], [6, 0, 4, 9, 2]],
  Bbma9: [46, [57, 60, 62, 65], [9, 2, 5, 0, 7]],
  Gm9: [43, [53, 57, 58, 62], [10, 5, 9, 2, 7]],
  A7alt: [45, [55, 61, 65, 70], [1, 7, 5, 10, 4]],
};
const SONG = ["Dm9", "G13", "Cma9", "A7b13", "Fma9", "Bb13", "Em9", "A7b9", "Dm9", "G13", "Em9", "A7b13", "Abma9", "Dbma9", "Cma9", "Gsus"];

// The carols. A bar is its notes: "G1.5" is a G held for a beat and a half, ' an octave up, , down.
const PITCH = { C: 72, D: 74, E: 76, F: 77, G: 79, A: 81, B: 83 };
const bars = (tune) => tune.split("|").map((bar) => {
  let b = 0;
  const notes = [];
  for (const [, n, s, o, l] of bar.matchAll(/([A-GR])([b#]?)([',]?)([\d.]*)/g)) {
    const len = Number(l) || 1;
    if (n !== "R") notes.push([b, PITCH[n] + (s === "#" ? 1 : s === "b" ? -1 : 0) + (o === "'" ? 12 : o === "," ? -12 : 0), len]);
    b += len;
  }
  return notes;
});
const REST = "R3 D|"; // the pickup into the first carol
const GOD_REST = "D A A G|F E D C|D E F G|A3 D|D A A G|F E D C|D E F G|A3 A|Bb G A Bb|C' D' A G|F D E F|G2 F G|A2 Bb A|A G F E|D2 F E.5 D.5|G2 F G|A Bb C' D'|A G F E|D4";
const JINGLE = "E E E2|E E E2|E G C1.5 D.5|E4|F F F1.5 F.5|F E E E.5 E.5|E D D E|D2 G2|E E E2|E E E2|E G C1.5 D.5|E4|F F F1.5 F.5|F E E E.5 E.5|G G F D|C4";
const DECK_A = "G1.5 F.5 E D|C D E C|D.5 E.5 F.5 D.5 E1.5 D.5|C B, C2|";
const DECK = `${DECK_A}${DECK_A}D1.5 E.5 F D|E1.5 F.5 G D|E.5 F#.5 G A.5 B.5 C'|B A G2|G1.5 F.5 E D|C D E C|A.5 A.5 A.5 A.5 G1.5 F.5|E D C2`;
const CAROLS = [
  { chords: "Dm9 Bbma9 Gm9 A7alt", tune: null, last: bars(REST)[0] },
  { chords: "Dm9 Bbma9 Gm9 A7alt Dm9 Bbma9 Gm9 A7alt Gm9 F69 Bbma9 C9sus F69 Bbma9 Dm9 C9sus F69 A7alt Dm9", tune: bars(GOD_REST) },
  { chords: "Dm9 G13 Cma9 Am9 Dm9 Gsus", tune: null },
  { chords: "Cma9 C69 Am9 C13 F69 CoverE D9 Gsus Cma9 C69 Am9 C13 F69 CoverE G13 C69", tune: bars(JINGLE), bells: true },
  { chords: "Am9 Dm9 G13 Cma9 Dm9 Gsus", tune: null },
  { chords: "Cma9 Am9 Dm9 C69 CoverE Am9 Dm9 C69 Dm9 Em7 D9 G13 Cma9 Am9 F69 C69", tune: bars(DECK), bells: true },
  { chords: "Am9 Dm9 Em9 A7b9 Dm9 G13 Cma9 A7b13", tune: null },
].flatMap(({ chords, tune, last, bells }) => {
  const c = chords.split(" ");
  return c.map((chord, i) => ({ chord, tune: tune?.[i] || (last && i === c.length - 1 ? last : null), bells: !!bells }));
});
const EVENING = SONG.map((chord) => ({ chord, tune: null, bells: false }));

// Where the piano plays in a bar: [beat, length in beats, strength].
const COMP = [
  [[0, 1.4, 1], [1.5, 2.2, 0.8]],
  [[0, 3.4, 0.95]],
  [[0.5, 1.2, 0.8], [2.5, 1.4, 0.9]],
  [[0, 1.8, 1], [2.5, 0.5, 0.6], [3.5, 0.5, 0.7]],
  [[1, 0.6, 0.7], [1.5, 2.4, 0.9]],
];
// Rhythms for a two-bar phrase of the vibraphone.
const LICK = [
  [0.5, 1, 1.5, 2.5, 4],
  [1.5, 2, 2.5, 3.5, 5.5],
  [0, 1.5, 2, 3.5],
  [2.5, 3, 3.5, 4.5, 5, 6.5],
  [1, 1.5, 4.5, 5.5],
];

function kit(ctx, out) {
  const bus = ctx.createGain();
  const soft = ctx.createBiquadFilter();
  soft.type = "lowpass";
  soft.frequency.value = 6800;
  soft.Q.value = 0.3;
  bus.connect(soft).connect(out);
  // A small warm room of its own.
  const n = Math.floor(ctx.sampleRate * 1.8);
  const ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let last = 0;
    for (let i = 0; i < n; i++) {
      last += ((Math.random() * 2 - 1) * (1 - i / n) ** 4 - last) * 0.35; // dull the tail
      d[i] = last;
    }
  }
  const room = ctx.createConvolver();
  room.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  room.connect(wet).connect(bus);
  const hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = hiss.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return { ctx, bus, room, hiss };
}

function voice(k, t, len, pan, wet) {
  const g = k.ctx.createGain();
  const p = k.ctx.createStereoPanner();
  p.pan.value = pan;
  g.connect(p).connect(k.bus);
  if (wet) p.connect(k.room);
  g.gain.setValueAtTime(0.0001, t);
  return g;
}
function osc(k, type, f, t, end, to) {
  const o = k.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.connect(to);
  o.start(t);
  o.stop(end);
  return o;
}

// Electric piano: one sine bends another, and the bend dies away faster than the note.
function piano(k, m, t, len, v) {
  const f = hz(m);
  const end = t + len + 0.5;
  const g = voice(k, t, len, (m - 60) / 28, true);
  g.gain.exponentialRampToValueAtTime(v, t + 0.012);
  g.gain.exponentialRampToValueAtTime(v * 0.35, t + Math.min(len, 1.1));
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  const body = osc(k, "sine", f, t, end, g);
  const bend = k.ctx.createGain();
  bend.gain.setValueAtTime(f * 1.3, t);
  bend.gain.exponentialRampToValueAtTime(f * 0.12, t + 0.7);
  bend.connect(body.frequency);
  osc(k, "sine", f, t, end, bend);
  const tine = k.ctx.createGain();
  tine.gain.setValueAtTime(0.16, t);
  tine.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  tine.connect(g);
  osc(k, "sine", f * 6, t, t + 0.24, tine);
}

function vibes(k, m, t, len, v) {
  const f = hz(m);
  const end = t + len + 1.3;
  const g = voice(k, t, len, 0.28, true);
  g.gain.exponentialRampToValueAtTime(v, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  const fan = k.ctx.createGain(); // the turning fans under the bars
  fan.gain.value = 0.8;
  fan.connect(g);
  const depth = k.ctx.createGain();
  depth.gain.value = 0.2;
  depth.connect(fan.gain);
  osc(k, "sine", 4.6, t, end, depth);
  osc(k, "sine", f, t, end, fan);
  const bar = k.ctx.createGain();
  bar.gain.setValueAtTime(0.2, t);
  bar.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  bar.connect(g);
  osc(k, "sine", f * 4, t, t + 0.32, bar);
}

function bass(k, m, t, len, v) {
  const f = hz(m);
  const end = t + len + 0.12;
  const g = voice(k, t, len, 0, false);
  g.gain.exponentialRampToValueAtTime(v, t + 0.014);
  g.gain.exponentialRampToValueAtTime(v * 0.4, t + len);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  const wood = k.ctx.createBiquadFilter();
  wood.type = "lowpass";
  wood.frequency.setValueAtTime(1300, t);
  wood.frequency.exponentialRampToValueAtTime(420, t + 0.3);
  wood.connect(g);
  const o = osc(k, "triangle", f * 0.985, t, end, wood);
  o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
  osc(k, "sine", f, t, end, wood);
}

function brush(k, t, len, v, from, q, swell) {
  const g = voice(k, t, len, -0.22, true);
  g.gain.exponentialRampToValueAtTime(v, t + (swell ? len * 0.6 : 0.004));
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  const s = k.ctx.createBufferSource();
  const b = k.ctx.createBiquadFilter();
  s.buffer = k.hiss;
  s.loop = true;
  b.type = "bandpass";
  b.frequency.value = from;
  b.Q.value = q;
  s.connect(b).connect(g);
  s.start(t, (t * 7.3) % 1.5);
  s.stop(t + len + 0.02);
}

// Sleigh bells: a few high partials that do not agree with each other.
function bells(k, t, v) {
  const g = voice(k, t, 0.2, 0.35, true);
  g.gain.exponentialRampToValueAtTime(v, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  for (const f of [3920, 4710, 5630, 6480]) osc(k, "sine", f * (0.995 + (t % 0.01)), t, t + 0.18, g);
}

// The tune, a little loose: some notes come half a beat early, and a bell doubles it above.
function sing(k, notes, t, r) {
  let free = 0;
  for (const [b, m, len] of notes) {
    const early = b >= 1 && b % 1 === 0 && b - free >= -0.01 && len >= 1 && r() < 0.18 ? 0.5 : 0;
    const at = t + when(b - early) + 0.01 + r() * 0.012;
    const v = (b === 0 || b === 2 ? 0.1 : 0.085) * (0.88 + r() * 0.2);
    vibes(k, m, at, (len + early) * BEAT * 0.8, v);
    vibes(k, m + 12, at + 0.008, 0.2, v * 0.14);
    free = b + len;
  }
}

// Plays bar number `n` starting at time `t`.
export function playBar(k, n, t, song = festive() ? CAROLS : EVENING) {
  const r = seeded(n * 7919 + 11);
  const here = song[n % song.length];
  const [root, chord, scale] = C[here.chord];
  const next = C[song[(n + 1) % song.length].chord][0];
  const late = () => (r() - 0.5) * 0.014; // nobody plays exactly on the beat

  for (const [b, len, v] of COMP[Math.floor(r() * COMP.length)]) {
    chord.forEach((m, i) => piano(k, m, t + when(b) + i * 0.009 + Math.abs(late()), len * BEAT, 0.085 * v * (0.85 + r() * 0.3)));
  }

  // Bass: root, fifth, and a step into the next chord.
  const low = (m) => (m > 45 ? m - 12 : m);
  bass(k, low(root), t + Math.abs(late()), 1.6 * BEAT, 0.075);
  if (r() < 0.3) bass(k, low(root), t + when(1.5), 0.35 * BEAT, 0.04);
  bass(k, low(root + (r() < 0.75 ? 7 : 4)), t + when(2) + Math.abs(late()), 1.2 * BEAT, 0.064);
  if (r() < 0.7) bass(k, low(next) + (r() < 0.5 ? 1 : -1), t + when(r() < 0.5 ? 3 : 3.5), 0.5 * BEAT, 0.055);

  // Brushes: a stir on every beat, a slap on two and four, a light cymbal in swing.
  for (let b = 0; b < 4; b++) brush(k, t + when(b), BEAT * 0.95, b % 2 ? 0.024 : 0.017, 2600, 0.5, true);
  for (const b of [1, 3]) brush(k, t + when(b) + late() + 0.004, 0.13, 0.075, 1900, 0.8);
  for (const b of [0, 1, 1.5, 2, 3, 3.5]) brush(k, t + when(b), b % 1 ? 0.07 : 0.16, b % 1 ? 0.03 : 0.045, 7200, 1.2);

  if (here.bells) for (const b of [0, 1, 1.5, 2, 3, 3.5]) bells(k, t + when(b), b % 1 ? 0.0035 : 0.007);
  if (here.tune) return sing(k, here.tune, t, r);

  // Between tunes the vibraphone answers in two-bar phrases and leaves room between them.
  const p = Math.floor(n / 2);
  const pr = seeded(p * 104729 + 5);
  if (n % song.length < 2 || pr() < 0.34) return;
  const lick = LICK[Math.floor(pr() * LICK.length)];
  let at = 74 + Math.floor(pr() * 5);
  const down = pr() < 0.55 ? -1 : 1;
  lick.forEach((b, i) => {
    const turn = pr();
    const mine = Math.floor(b / 4) === n % 2;
    const last = i === lick.length - 1;
    at += (turn < 0.72 ? down : -down) * (turn < 0.3 ? 4 : 2);
    if (at > 84) at -= 7;
    if (at < 67) at += 7;
    if (!mine) return;
    const pool = last ? scale.slice(0, 3) : scale;
    let m = at;
    for (let d = 0; d < 7; d++) {
      if (pool.includes((at + d) % 12)) { m = at + d; break; }
      if (pool.includes((at - d + 12) % 12)) { m = at - d; break; }
    }
    vibes(k, m, t + when(b % 4) + 0.012, (last ? 1.8 : 0.5) * BEAT, (last ? 0.1 : 0.085) * (0.8 + pr() * 0.3));
  });
}

export const makeKit = kit;
export const CAROL_BARS = CAROLS.length;

// Starts the tune on `ctx`, and returns a function that fades it out.
export function jazz(ctx, out, level = 1) {
  const fader = ctx.createGain();
  fader.gain.setValueAtTime(0.0001, ctx.currentTime);
  fader.gain.exponentialRampToValueAtTime(level, ctx.currentTime + 4);
  fader.connect(out);
  const k = kit(ctx, fader);
  let n = 0;
  try {
    n = Number(sessionStorage.getItem(KEY)) || 0;
  } catch {}
  let t = ctx.currentTime + 0.15;
  const ahead = () => {
    while (t < ctx.currentTime + 1.6) {
      if (t < ctx.currentTime) t = ctx.currentTime + 0.05; // the page was busy: carry on from here
      playBar(k, n, t);
      t += BAR;
      n += 1;
      try {
        sessionStorage.setItem(KEY, String(n));
      } catch {}
    }
  };
  ahead();
  const timer = setInterval(ahead, 400);
  return () => {
    clearInterval(timer);
    const now = ctx.currentTime;
    fader.gain.cancelScheduledValues(now);
    fader.gain.setValueAtTime(Math.max(0.0001, fader.gain.value), now);
    fader.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    setTimeout(() => fader.disconnect(), 700);
  };
}
