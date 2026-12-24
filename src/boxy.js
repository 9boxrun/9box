// Boxy, the cube in the corner. He watches the pointer, and a click opens a small panel that takes a question
// to the app's chat with Claude. His 3D body loads after the page is ready.
import { festive } from "./season.js";
import { play } from "./sound.js";
import { h } from "./util.js";

const ASK_KEY = "nb_ask";
const still = matchMedia("(prefers-reduced-motion: reduce)");
const store = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

// The question a visitor asked Boxy on another page, once.
export function askedBefore() {
  const q = store(() => sessionStorage.getItem(ASK_KEY));
  store(() => sessionStorage.removeItem(ASK_KEY));
  return q;
}

// Elsewhere than in the app the question travels in this tab's storage, never in the address.
function carry(q) {
  store(() => sessionStorage.setItem(ASK_KEY, q));
  const a = h("a", { href: "/app#chat", hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}

const CHIPS = ["Sum up the last 24 hours on Pons", "Which new coins have real trading?", "How do creator fees work?"];

export function startBoxy({ ask = carry } = {}) {
  const canvas = h("canvas", { width: 240, height: 240, "aria-hidden": "true" });
  const button = h("button.boxy-b", { type: "button", "aria-label": "Boxy. Ask Claude a question", "aria-expanded": "false", "aria-controls": "boxySay" }, canvas);
  const field = h("textarea", { rows: 1, maxlength: 2000, "aria-label": "Your question", placeholder: "Ask Boxy" });
  const go = h("button.boxy-go", { type: "submit", "aria-label": "Send" }, "↑");
  const say = h("form.boxy-say", { id: "boxySay", hidden: true, autocomplete: "off" },
    h("p.boxy-hi", { text: "Hi, I'm Boxy." }),
    h("p.boxy-sub", { text: "I take your question to Claude Haiku 5.5, which reads live Pons numbers before it answers. You sign in with a wallet and pay per reply." }),
    h("div.boxy-chips", {}, CHIPS.map((q) => h("button", { type: "button", text: q, onclick: () => send(q) }))),
    h("div.boxy-row", {}, field, go));
  const hello = h("span.boxy-hey", { hidden: true, "aria-hidden": "true", text: "Hi, I'm Boxy" });
  const box = h("div.boxy", { hidden: true }, say, hello, button);
  document.body.append(box);
  // On a phone the app has a menu bar at the bottom, and there he is its Ask button.
  const phone = matchMedia("(max-width:940px)");
  const tab = document.querySelector(".dock [data-tab=chat]");
  const seat = () => {
    const docked = !!tab && phone.matches;
    box.classList.toggle("docked", docked);
    if (docked && boxy) tab.prepend(canvas);
    else button.append(canvas);
  };
  phone.addEventListener("change", seat);
  tab?.addEventListener("click", () => {
    at.hop = 0;
    at.joy = 0.9;
  });
  let was = 0;
  addEventListener("scroll", () => {
    const y = scrollY;
    const end = y + innerHeight > document.documentElement.scrollHeight - 60;
    if (Math.abs(y - was) < 8 && !end) return;
    box.classList.toggle("away", say.hidden && y > was && !end);
    was = y;
  }, { passive: true });

  let boxy = null;
  let raf = 0;
  let last = 0;
  let t0 = 0;
  let seen = false;
  const at = { x: 0, y: 0, tx: 0, ty: 0, hop: 1, wave: 0, joy: 0, talk: 0 };
  let away = 0; // when the pointer last moved

  const open = (on) => {
    say.hidden = !on;
    hello.hidden = true;
    button.setAttribute("aria-expanded", String(on));
    if (on) {
      at.hop = 0;
      at.joy = 0.9;
      play("ok");
      if (matchMedia("(hover:hover)").matches) field.focus({ preventScroll: true });
    }
    poke();
  };
  function send(text) {
    const q = text.trim();
    if (!q) return field.focus();
    field.value = "";
    open(false);
    ask(q);
  }
  button.addEventListener("click", () => open(say.hidden));
  say.addEventListener("submit", (e) => {
    e.preventDefault();
    send(field.value);
  });
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(field.value);
    }
  });
  field.addEventListener("input", () => (at.talk = 0.25));
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || say.hidden) return;
    open(false);
    button.focus();
  });
  document.addEventListener("pointerdown", (e) => !say.hidden && !box.contains(e.target) && open(false));
  addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    at.tx = Math.tanh((e.clientX - r.x - r.width / 2) / 320);
    at.ty = Math.tanh((e.clientY - r.y - r.height / 2) / 260);
    away = performance.now();
  }, { passive: true });

  function frame(now) {
    raf = 0;
    if (!boxy || !seen || document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    // Thirty frames a second are plenty for a figure this small.
    if (now - last > 30) {
      last = now;
      const t = (now - t0) / 1000;
      if (now - away > 6000) { // nobody is moving the pointer, so he looks around
        at.tx = Math.sin(t * 0.5) * 0.55 - 0.2;
        at.ty = Math.sin(t * 0.33 + 1) * 0.3;
      }
      const k = 1 - Math.exp(-dt * 9);
      at.x += (at.tx - at.x) * k;
      at.y += (at.ty - at.y) * k;
      at.hop = Math.min(1, at.hop + dt / 0.62);
      at.wave = Math.max(0, at.wave - dt);
      at.joy = Math.max(0, at.joy - dt);
      at.talk = Math.max(0, at.talk - dt);
      boxy.draw({ t, x: at.x, y: at.y, hop: at.hop, wave: Math.min(1, at.wave * 3), joy: at.joy > 0 ? 1 : 0, talk: at.talk > 0 ? 1 : 0 });
    }
    raf = requestAnimationFrame(frame);
  }
  function poke() {
    if (!boxy) return;
    if (still.matches) return boxy.draw({ t: 1 });
    raf ||= requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", poke);
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    poke();
  }).observe(canvas);

  async function load() {
    try {
      const { makeBoxy } = await import("./boxy3d.js");
      boxy = makeBoxy(canvas, { hat: festive(), size: 128, ratio: Math.min(2, devicePixelRatio || 1) });
    } catch {
      return box.remove(); // no WebGL here: the chat is still in the menu
    }
    canvas.addEventListener("webglcontextlost", () => box.remove());
    box.hidden = false;
    seat();
    t0 = last = performance.now();
    seen = true;
    poke();
    if (still.matches || store(() => sessionStorage.getItem("nb_boxy"))) return;
    store(() => sessionStorage.setItem("nb_boxy", "1"));
    at.hop = 0;
    at.wave = 3;
    hello.hidden = !say.hidden;
    setTimeout(() => (hello.hidden = true), 5200);
  }
  const soon = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 3000 }) : (f) => setTimeout(f, 900);
  soon(load);

  return {
    // He steps aside where a chat is already on the screen.
    show(on) {
      box.classList.toggle("off", !on);
      if (!on && !say.hidden) open(false);
    },
  };
}
