// The nine most traded coins as glass boxes on a 3 by 3 floor. A box's height is the coin's
// 24 hour volume, on one linear scale from zero. Every small cube that lands on a box or leaves it is a
// real trade: green for a buy, pink for a sell, larger for more ETH.
const PLINTH = 0.13;
const TALL = 1.72; // the busiest coin's height
const still = matchMedia("(prefers-reduced-motion:reduce)");

export class BoxField {
  constructor(canvas, { onpick, tip, label }) {
    Object.assign(this, { canvas, onpick, tip, label, boxes: [], drops: [], yaw: 0, aim: 0, hover: null, on: false, images: new Map() });
    this.g = canvas.getContext("2d");
    new ResizeObserver(() => this.size()).observe(canvas.parentElement);
    new IntersectionObserver(([e]) => ((this.seen = e.isIntersecting), this.wake())).observe(canvas);
    document.addEventListener("visibilitychange", () => this.wake());
    canvas.addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      this.aim = ((e.clientX - r.left) / r.width - 0.5) * 0.36;
      this.point(e.clientX - r.left, e.clientY - r.top);
    });
    canvas.addEventListener("pointerleave", () => ((this.aim = 0), this.point(-1, -1)));
    canvas.addEventListener("click", (e) => {
      const r = canvas.getBoundingClientRect();
      const b = this.hit(e.clientX - r.left, e.clientY - r.top);
      if (b) onpick(b.coin);
    });
  }

  size() {
    const box = this.canvas.parentElement;
    this.W = box.clientWidth;
    this.H = box.clientHeight;
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = this.W * this.dpr;
    this.canvas.height = this.H * this.dpr;
    this.wake(true);
  }

  image(coin) {
    if (!coin.logo) return null;
    let im = this.images.get(coin.token);
    if (!im) {
      im = new Image();
      im.onload = () => ((im.ok = true), this.wake(true));
      im.src = `/api/logo?token=${coin.token}`;
      this.images.set(coin.token, im);
    }
    return im.ok ? im : null;
  }

  // Coins keep their place on the floor while they stay in the top nine.
  set(coins) {
    const top = coins.slice(0, 9);
    const max = Math.max(...top.map((c) => c.vol), 1e-9);
    const keep = new Map(this.boxes.map((b) => [b.coin.token, b]));
    // The busiest coin starts at the back, so tall boxes don't hide short ones.
    const free = [0, 1, 3, 4, 2, 6, 5, 7, 8].filter((slot) => !top.some((c) => keep.get(c.token)?.slot === slot));
    this.boxes = top.map((coin, i) => {
      const old = keep.get(coin.token);
      return { coin, slot: old ? old.slot : free.shift(), to: coin.vol / max, h: old ? old.h : still.matches ? coin.vol / max : 0, glow: old?.glow || 0, tint: old?.tint || 0, wait: old ? 0 : i * 5 };
    });
    this.wake(true);
  }

  trade(token, buy, eth) {
    const b = this.boxes.find((x) => x.coin.token === token);
    if (!b) return;
    b.glow = 1;
    b.tint = buy ? 1 : -1;
    if (!still.matches) this.drops.push({ token, buy, t: 0, size: 0.07 + Math.min(0.17, Math.sqrt(eth) * 0.16), spin: Math.random() * 0.8 - 0.4 });
    this.wake(true);
  }

  wake(once) {
    if (once) this.dirty = true;
    if (this.raf || !this.W || document.hidden || this.seen === false) return;
    const step = (now) => {
      this.raf = 0;
      if (document.hidden || this.seen === false) return;
      const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
      this.last = now;
      if (!still.matches || this.dirty) this.draw(now / 1000, dt);
      this.dirty = false;
      if (!still.matches) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  // World to screen: turned by yaw, seen from above, no perspective, so faces stay parallelograms.
  p(x, z, y) {
    const { sin, cos } = this;
    return [this.cx + (x * cos - z * sin) * this.k, this.cy + (x * sin + z * cos) * this.k * 0.52 - y * this.k * 0.854];
  }

  draw(time, dt) {
    const { g, W, H } = this;
    this.yaw += (this.aim - this.yaw) * Math.min(1, dt * 3);
    const a = Math.PI / 4 + this.yaw + (still.matches ? 0 : Math.sin(time * 0.35) * 0.1);
    this.sin = Math.sin(a);
    this.cos = Math.cos(a);
    this.k = Math.min(W / 4.7, (H - 58) / 4.2);
    this.cx = W / 2;
    this.cy = H - 6 - this.k * 1.52;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    this.floor(time);
    for (const b of this.boxes) {
      b.x = ((b.slot % 3) - 1) * 1.08;
      b.z = (Math.floor(b.slot / 3) - 1) * 1.08;
      if (b.wait > 0) b.wait -= dt * 60;
      else b.h += (b.to - b.h) * Math.min(1, dt * 3.2);
      b.glow = Math.max(0, b.glow - dt * 0.7);
      b.depth = b.x * this.sin + b.z * this.cos;
    }
    for (const b of [...this.boxes].sort((m, n) => m.depth - n.depth)) {
      this.box(b, time);
      for (const d of this.drops) if (d.token === b.coin.token) this.drop(d, b, dt);
    }
    this.drops = this.drops.filter((d) => d.t < 1);
    this.tags();
  }

  // A name tag over every box, moved up where two would overlap.
  tags() {
    const { g } = this;
    const small = this.k < 92;
    const size = small ? 11 : 13;
    const font = (w) => `${w} ${size}px "Plus Jakarta Sans",system-ui,sans-serif`;
    const placed = [];
    const list = this.boxes.map((b) => ({ b, at: this.p(b.x, b.z, PLINTH + b.h * TALL + 0.03) })).sort((m, n) => n.at[1] - m.at[1]);
    for (const { b, at } of list) {
      g.font = font(700);
      let name = b.coin.symbol;
      const max = small ? 62 : 96;
      while (g.measureText(name).width > max && name.length > 2) name = `${name.replace(/…$/, "").slice(0, -1)}…`;
      const nw = g.measureText(name).width;
      g.font = font(500);
      const value = small ? "" : this.label(b.coin);
      const w = Math.max(nw, g.measureText(value).width) + (small ? 12 : 18);
      const ht = small ? 19 : 38;
      const x = Math.max(2, Math.min(this.W - w - 2, at[0] - w / 2));
      const from = at[1] - this.k * 0.27;
      let y = from - ht - 8;
      for (let again = true, n = 0; again && n < 9; n++) {
        const o = placed.find((q) => x < q.x + q.w + 3 && q.x < x + w + 3 && y < q.y + q.ht + 3 && q.y < y + ht + 3);
        again = !!o;
        if (o) y = o.y - ht - 4;
      }
      y = Math.max(2, y);
      placed.push({ x, y, w, ht });
      g.strokeStyle = "rgba(203,191,255,.55)";
      g.beginPath();
      g.moveTo(at[0], y + ht);
      g.lineTo(at[0], from);
      g.stroke();
      g.beginPath();
      g.roundRect(x, y, w, ht, small ? 7 : 11);
      g.fillStyle = this.hover === b ? "rgba(74,58,190,.97)" : "rgba(20,14,62,.92)";
      g.fill();
      g.strokeStyle = b.glow > 0 ? `rgba(${b.tint > 0 ? "0,230,90" : "255,92,148"},${0.3 + b.glow * 0.7})` : "rgba(203,191,255,.32)";
      g.stroke();
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "#fff";
      g.font = font(700);
      g.fillText(name, x + w / 2, y + (small ? ht / 2 + 0.5 : 12.5));
      if (value) {
        g.fillStyle = "#cdc4f5";
        g.font = font(500);
        g.fillText(value, x + w / 2, y + 27);
      }
    }
  }

  floor(time) {
    const { g } = this;
    const R = 2.05;
    const [cx, cy] = this.p(0, 0, 0);
    // Flattened like the floor, and small enough to fade out inside the canvas.
    const reach = Math.min(this.k * 2.9, this.W / 2, (this.H - cy) / 0.52);
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, reach);
    glow.addColorStop(0, "rgba(122,92,255,.5)");
    glow.addColorStop(1, "rgba(122,92,255,0)");
    g.save();
    g.translate(cx, cy);
    g.scale(1, 0.52);
    g.fillStyle = glow;
    g.fillRect(-reach, -reach, reach * 2, reach * 2);
    g.restore();
    g.lineWidth = 1;
    for (let i = -6; i <= 6; i++) {
      const v = (i / 6) * R;
      const wave = 0.07 + 0.07 * Math.max(0, Math.sin(time * 0.9 + i * 0.7));
      g.strokeStyle = `rgba(203,191,255,${wave})`;
      g.beginPath();
      g.moveTo(...this.p(v, -R, 0));
      g.lineTo(...this.p(v, R, 0));
      g.moveTo(...this.p(-R, v, 0));
      g.lineTo(...this.p(R, v, 0));
      g.stroke();
    }
  }

  quad(pts) {
    const { g } = this;
    g.beginPath();
    pts.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q)));
    g.closePath();
  }

  // Runs `paint` in a w by ht space mapped onto the parallelogram o, o+u, o+v.
  onFace(o, u, v, w, ht, paint) {
    const { g } = this;
    g.save();
    g.transform((u[0] - o[0]) / w, (u[1] - o[1]) / w, (v[0] - o[0]) / ht, (v[1] - o[1]) / ht, o[0], o[1]);
    paint(g);
    g.restore();
  }

  prism(x, z, r, y0, y1, left, right, edge) {
    const { g } = this;
    const f = [this.p(x - r, z + r, y1), this.p(x + r, z + r, y1), this.p(x + r, z + r, y0), this.p(x - r, z + r, y0)];
    const s = [this.p(x + r, z + r, y1), this.p(x + r, z - r, y1), this.p(x + r, z - r, y0), this.p(x + r, z + r, y0)];
    const t = [this.p(x - r, z - r, y1), this.p(x + r, z - r, y1), this.p(x + r, z + r, y1), this.p(x - r, z + r, y1)];
    for (const [face, c] of [[f, left], [s, right]]) {
      const gr = g.createLinearGradient(0, face[0][1], 0, face[2][1]);
      gr.addColorStop(0, c[0]);
      gr.addColorStop(1, c[1]);
      g.fillStyle = gr;
      this.quad(face);
      g.fill();
      g.strokeStyle = edge;
      g.stroke();
    }
    return { f, s, t };
  }

  text(g, str, x, y, max, size, align = "center", weight = 700) {
    g.textAlign = align;
    g.textBaseline = "middle";
    do g.font = `${weight} ${size}px "Plus Jakarta Sans",system-ui,sans-serif`;
    while (g.measureText(str).width > max && --size > 9);
    let out = str;
    while (g.measureText(out).width > max && out.length > 2) out = `${out.slice(0, -2)}…`;
    g.fillText(out, x, y);
  }

  box(b, time) {
    const { g } = this;
    const { x, z, coin } = b;
    const up = b.h * TALL + 0.03;
    const lit = this.hover === b ? 1 : 0;
    const gl = b.glow;
    const c = b.tint > 0 ? "0,230,90" : "255,92,148";
    g.lineWidth = 1;

    const base = this.prism(x, z, 0.46, 0, PLINTH, ["rgba(46,38,128,.96)", "rgba(24,18,74,.96)"], ["rgba(62,36,142,.96)", "rgba(30,16,82,.96)"], "rgba(203,191,255,.3)");
    this.quad(base.t);
    g.fillStyle = "rgba(58,46,150,.96)";
    g.fill();
    g.stroke();

    // The glass column: height is volume.
    const r = 0.36;
    const y1 = PLINTH + up;
    g.strokeStyle = "rgba(255,255,255,.16)";
    g.beginPath();
    g.moveTo(...this.p(x - r, z - r, PLINTH));
    g.lineTo(...this.p(x - r, z - r, y1));
    g.moveTo(...this.p(x - r, z + r, PLINTH));
    g.lineTo(...this.p(x - r, z - r, PLINTH));
    g.lineTo(...this.p(x + r, z - r, PLINTH));
    g.stroke();
    const al = 0.62 + lit * 0.2;
    const col = this.prism(x, z, r, PLINTH, y1, [`rgba(150,160,255,${al + 0.2})`, `rgba(76,70,226,${al - 0.16})`], [`rgba(190,130,255,${al + 0.16})`, `rgba(112,36,214,${al - 0.12})`], "rgba(255,255,255,.55)");

    // A sheen that travels up the column.
    if (!still.matches && up > 0.12) {
      const at = ((time * 0.28 + b.slot * 0.17) % 1.5) * up;
      if (at < up) {
        const w = Math.min(0.16, up - at);
        for (const [m, n] of [[[x - r, z + r], [x + r, z + r]], [[x + r, z + r], [x + r, z - r]]]) {
          this.quad([this.p(...m, PLINTH + at), this.p(...n, PLINTH + at), this.p(...n, PLINTH + at + w), this.p(...m, PLINTH + at + w)]);
          g.fillStyle = "rgba(255,255,255,.13)";
          g.fill();
        }
      }
    }
    if (gl > 0) {
      for (const face of [col.f, col.s]) {
        this.quad(face);
        g.fillStyle = `rgba(${c},${gl * 0.42})`;
        g.fill();
      }
    }

    // The logo lies on top.
    this.quad(col.t);
    g.fillStyle = "#cfc6ff";
    g.fill();
    const im = this.image(coin);
    if (im) this.onFace(col.t[0], col.t[1], col.t[3], 100, 100, (q) => q.drawImage(im, 0, 0, 100, 100));
    else {
      g.fillStyle = "#2a1fb0";
      this.onFace(col.t[0], col.t[1], col.t[3], 100, 100, (q) => this.text(q, coin.symbol.slice(0, 1), 50, 54, 90, 64));
    }
    this.quad(col.t);
    g.strokeStyle = gl > 0 ? `rgba(${c},${0.5 + gl * 0.5})` : "rgba(255,255,255,.9)";
    g.lineWidth = 1.5 + gl * 1.5 + lit;
    g.stroke();
    g.lineWidth = 1;

    b.shape = [col.t[0], col.t[1], col.s[1], base.s[1], base.s[2], base.f[2], base.f[3], base.f[0], col.f[0]];
  }

  drop(d, b, dt) {
    const { g } = this;
    d.t += dt / 1.25;
    const top = PLINTH + 0.03 + b.h * TALL;
    const k = Math.min(1, d.t);
    const fall = d.buy ? (1 - k * k) * 1.7 : k * k * 1.7;
    const alpha = d.buy ? Math.min(1, k * 5) * (k > 0.9 ? (1 - k) * 10 : 1) : (1 - k) * Math.min(1, k * 8 + 0.4);
    g.globalAlpha = Math.max(0, alpha);
    const hue = d.buy ? ["rgba(120,255,160,.98)", "rgba(0,160,50,.9)"] : ["rgba(255,150,190,.98)", "rgba(210,30,100,.9)"];
    const y = top + fall;
    const q = this.prism(b.x, b.z, d.size, y, y + d.size * 2, hue, [hue[1], hue[1]], "rgba(255,255,255,.7)");
    this.quad(q.t);
    g.fillStyle = d.buy ? "#d5ffe1" : "#ffd9e7";
    g.fill();
    g.globalAlpha = 1;
  }

  hit(px, py) {
    const inside = (pts) => {
      let on = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) on = !on;
      }
      return on;
    };
    return [...this.boxes].sort((a, b) => b.depth - a.depth).find((b) => b.shape && inside(b.shape)) || null;
  }

  point(px, py) {
    const b = px < 0 ? null : this.hit(px, py);
    this.canvas.style.cursor = b ? "pointer" : "";
    if (b !== this.hover) this.wake(true);
    this.hover = b;
    this.tip(b?.coin || null, px, py, this.W);
  }
}
