// The brand's cube, painted small so that each canvas pixel becomes one lamp.
// (cx, cy) is the corner all three faces share, `e` the edge, and `k` how far the top, left
// and right faces have come together: 0 is away and dark, 1 is in place.
const FACES = [
  { to: [0, -1.5], stops: ["#c9b4fb", "#a98cf0", "#b79cf8"] },
  { to: [-1.5, 0.8], stops: ["#4f63e8", "#3d3fd6", "#2b1fc0"] },
  { to: [1.5, 0.8], stops: ["#a03df0", "#7a22e0", "#4d14bd"] },
];

export function paintCube(g, cx, cy, e, k = [1, 1, 1]) {
  const w = e * 0.866;
  const T = [0, -e];
  const L = [-w, -e / 2];
  const R = [w, -e / 2];
  const C = [0, 0];
  const l = [-w, e / 2];
  const r = [w, e / 2];
  const B = [0, e];
  const shapes = [[T, R, C, L], [L, C, B, l], [C, R, r, B]];
  const ends = [[T, C], [L, B], [R, B]];
  const line = (pts, close) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (close) g.closePath();
  };
  g.save();
  g.translate(cx, cy);
  FACES.forEach((f, i) => {
    if (k[i] <= 0) return;
    g.save();
    g.globalAlpha = Math.min(1, k[i] * 1.4);
    g.translate(f.to[0] * e * (1 - k[i]), f.to[1] * e * (1 - k[i]));
    const gr = g.createLinearGradient(...ends[i][0], ...ends[i][1]);
    f.stops.forEach((c, n) => gr.addColorStop(n / 2, c));
    line(shapes[i], true);
    g.fillStyle = gr;
    g.fill();
    g.restore();
  });
  const lit = Math.max(0, (Math.min(...k) - 0.8) * 5);
  if (lit > 0) {
    g.globalAlpha = Math.min(1, lit);
    g.lineJoin = "round";
    g.strokeStyle = "#fbf5ff";
    g.lineWidth = 1;
    line([L, C, R]);
    g.stroke();
    line([C, B]);
    g.stroke();
    g.globalAlpha *= 0.6;
    g.lineWidth = 0.7;
    line([T, R, r, B, l, L], true);
    g.stroke();
  }
  g.restore();
}
