// Boxy's body: the brand's cube with eyes, arms and feet, drawn with three.js. Every pose is a function of the
// time and of where he looks, so the same model works on a page and in a rendered video.
import {
  BufferAttribute, CapsuleGeometry, CircleGeometry, Color, ConeGeometry, DirectionalLight, Group, Mesh, MeshBasicMaterial,
  MeshPhysicalMaterial, MeshStandardMaterial, PMREMGenerator, PerspectiveCamera, Scene, SphereGeometry, TorusGeometry, WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

// The logo's colors, one pair per face: where the face is lit, and where it falls off.
const PAINT = {
  top: ["#d9ccff", "#a98cf0"],
  front: ["#7d74ff", "#4a35e2"],
  left: ["#4f63e8", "#2b1fc0"],
  right: ["#a03df0", "#5517c4"],
  under: ["#2a128c", "#1c0b66"],
};

const smooth = (x) => x * x * (3 - 2 * x);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

function paint(geo) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const out = new Float32Array(p.count * 3);
  const tone = Object.fromEntries(Object.entries(PAINT).map(([k, v]) => [k, v.map((c) => new Color(c))]));
  const c = new Color();
  const mix = new Color();
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const w = [[n.getX(i), "right", "left", (y + 1) / 2], [n.getY(i), "top", "under", (z + 1) / 2], [n.getZ(i), "front", "front", (y + 1 - x * 0.35) / 2]];
    c.setRGB(0, 0, 0);
    for (const [k, plus, minus, up] of w) {
      const [lit, dim] = tone[k >= 0 ? plus : minus];
      mix.copy(dim).lerp(lit, clamp(up));
      c.r += mix.r * k * k;
      c.g += mix.g * k * k;
      c.b += mix.b * k * k;
    }
    out.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute("color", new BufferAttribute(out, 3));
  return geo;
}

function santaHat() {
  const red = new MeshStandardMaterial({ color: "#e0243c", roughness: 0.62 });
  const fur = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.95 });
  const hat = new Group();
  const cone = new ConeGeometry(0.62, 1.15, 28, 18);
  const p = cone.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = (p.getY(i) + 0.575) / 1.15; // 0 at the brim, 1 at the tip, which flops over
    p.setX(i, p.getX(i) + 0.62 * k * k);
    p.setY(i, p.getY(i) - 0.34 * k * k * k);
  }
  cone.computeVertexNormals();
  const top = new Mesh(cone, red);
  top.position.y = 0.6;
  const brim = new Mesh(new TorusGeometry(0.6, 0.15, 14, 36), fur);
  brim.rotation.x = Math.PI / 2;
  brim.position.y = 0.06;
  const pom = new Mesh(new SphereGeometry(0.19, 18, 14), fur);
  pom.position.set(0.66, 0.84, 0);
  hat.add(top, brim, pom);
  return hat;
}

function eye() {
  const g = new Group();
  const white = new Mesh(new SphereGeometry(0.4, 32, 24), new MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.5 }));
  white.scale.set(0.86, 1.06, 0.42);
  const pupil = new Group();
  const dark = new Mesh(new SphereGeometry(0.25, 28, 20), new MeshPhysicalMaterial({ color: "#150a3f", roughness: 0.12, clearcoat: 1, envMapIntensity: 0.35 }));
  dark.scale.set(0.92, 1.1, 0.34);
  const lit = new MeshBasicMaterial({ color: "#ffffff" });
  const big = new Mesh(new CircleGeometry(0.078, 20), lit);
  big.position.set(0.075, 0.1, 0.092);
  const small = new Mesh(new CircleGeometry(0.036, 16), lit);
  small.position.set(-0.07, -0.09, 0.092);
  pupil.add(dark, big, small);
  g.add(white, pupil);
  g.userData = { pupil };
  return g;
}

export function makeBoxy(canvas, { hat = false, size = 120, ratio = 2 } = {}) {
  const gl = new WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: false });
  gl.setPixelRatio(ratio);
  gl.setSize(size, size, false);
  gl.toneMappingExposure = 1;
  const scene = new Scene();
  const room = new PMREMGenerator(gl);
  scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  room.dispose();
  const key = new DirectionalLight("#ffffff", 1.5);
  key.position.set(-2.5, 4, 5);
  const rim = new DirectionalLight("#ff8ef0", 1.4);
  rim.position.set(4, 1, -2);
  scene.add(key, rim);
  const cam = new PerspectiveCamera(26, 1, 0.1, 40);
  cam.position.set(0, 1.6, 10);
  cam.lookAt(0, hat ? 0.42 : 0.1, 0);

  const all = new Group();
  const body = new Group();
  all.add(body);
  scene.add(all);
  const skin = { roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.14 };
  body.add(new Mesh(paint(new RoundedBoxGeometry(2, 2, 2, 8, 0.36)), new MeshPhysicalMaterial({ vertexColors: true, ...skin })));

  const face = new Group();
  face.position.z = 1;
  body.add(face);
  const eyes = [-0.42, 0.42].map((x) => {
    const e = eye();
    e.position.set(x, 0.16, 0.02);
    face.add(e);
    return e;
  });
  const ink = new MeshStandardMaterial({ color: "#150a3f", roughness: 0.4 });
  // Closed, happy eyes, shown for a moment when he is pleased.
  const joy = [-0.42, 0.42].map((x) => {
    const a = new Mesh(new TorusGeometry(0.24, 0.055, 12, 28, Math.PI), ink);
    a.position.set(x, 0.1, 0.05);
    face.add(a);
    return a;
  });
  const smile = new Mesh(new TorusGeometry(0.17, 0.042, 12, 28, Math.PI), ink);
  smile.rotation.z = Math.PI;
  smile.position.set(0, -0.36, 0.02);
  const mouth = new Mesh(new SphereGeometry(0.16, 24, 16), ink);
  mouth.position.set(0, -0.44, 0);
  mouth.scale.set(1, 0.8, 0.22);
  const tongue = new Mesh(new SphereGeometry(0.1, 20, 14), new MeshStandardMaterial({ color: "#ff6f9f", roughness: 0.5 }));
  tongue.position.set(0, -0.07, 0.13);
  mouth.add(tongue);
  face.add(smile, mouth);
  for (const x of [-0.72, 0.72]) {
    const blush = new Mesh(new CircleGeometry(0.14, 24), new MeshBasicMaterial({ color: "#ff7fd0", transparent: true, opacity: 0.62 }));
    blush.position.set(x, -0.27, 0.012);
    blush.scale.y = 0.66;
    face.add(blush);
  }

  const limb = new MeshPhysicalMaterial({ color: "#6a3df0", ...skin });
  const arms = [-1, 1].map((s) => {
    const hinge = new Group();
    hinge.position.set(s * 1.02, -0.16, 0.3);
    const a = new Mesh(new CapsuleGeometry(0.16, 0.42, 8, 18), limb);
    a.position.y = -0.29;
    hinge.add(a);
    body.add(hinge);
    return hinge;
  });
  const feet = [-0.45, 0.45].map((x) => {
    const f = new Mesh(new SphereGeometry(0.27, 24, 16), new MeshPhysicalMaterial({ color: "#3a1fc4", ...skin }));
    f.scale.set(1, 0.62, 1.25);
    f.position.set(x, -1.08, 0.28);
    all.add(f);
    return f;
  });
  if (hat) {
    const h = santaHat();
    h.position.set(-0.2, 0.96, 0);
    h.rotation.z = 0.16;
    body.add(h);
  }

  return {
    gl,
    size(px, dpr = ratio) {
      gl.setPixelRatio(dpr);
      gl.setSize(px, px, false);
    },
    // t: seconds. x, y: where he looks, -1 to 1. turn: his resting angle. hop: 0 to 1 through a jump.
    // wave, joy, talk: 0 to 1.
    draw({ t = 0, x = 0, y = 0, turn = -0.32, hop = 0, wave = 0, joy: glad = 0, talk = 0 } = {}) {
      const up = hop > 0 && hop < 1 ? Math.sin(hop * Math.PI) : 0;
      const land = hop > 0.8 && hop < 1 ? Math.sin(((hop - 0.8) / 0.2) * Math.PI) : 0;
      const breath = Math.sin(t * 2.1);
      all.position.y = up * 0.46 + breath * 0.03;
      const squash = 1 + breath * 0.012 + up * 0.05 - land * 0.13;
      body.scale.set(2 - squash, squash, 2 - squash);
      body.position.y = (squash - 1) * 0.9;
      body.rotation.set(y * 0.2 + 0.03, turn + x * 0.5, Math.sin(t * 1.05) * 0.03 + Math.sin(t * 9) * 0.05 * wave);
      for (const f of feet) f.rotation.y = turn * 0.7 + x * 0.3;
      feet.forEach((f, i) => (f.position.y = -1.08 + up * (i ? 0.06 : 0.0) - all.position.y * (hop ? 0 : 1)));
      // A blink about every four seconds, now and then a double one.
      const beat = t % 4.3;
      const second = Math.floor(t / 4.3) % 3 === 1 ? Math.abs(beat - 0.42) : 9;
      const shut = clamp(1 - Math.min(Math.abs(beat - 0.12), second) / 0.085);
      const happy = glad > 0.5;
      for (const e of eyes) {
        e.visible = !happy;
        e.scale.set(1, 1 - 0.93 * smooth(shut), 1);
        e.userData.pupil.position.set(clamp(x * 1.25, -1, 1) * 0.12, clamp(-y * 1.25, -1, 1) * 0.15, 0.135);
      }
      for (const j of joy) j.visible = happy;
      const open = Math.max(talk * (0.45 + 0.55 * Math.abs(Math.sin(t * 13) * Math.sin(t * 7.3))), glad > 0.5 ? 1 : 0);
      mouth.visible = open > 0.12;
      smile.visible = !mouth.visible;
      mouth.scale.set(1, 0.25 + 0.65 * open, 0.22);
      arms[0].rotation.z = -0.42 - breath * 0.05 - up * 1.5;
      arms[1].rotation.z = 0.42 + breath * 0.05 + up * 1.5 + wave * (2.05 + Math.sin(t * 11) * 0.38);
      gl.render(scene, cam);
    },
    dispose() {
      gl.dispose();
    },
  };
}
