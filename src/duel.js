// The Duel screen: pick nine coins, run them against nine others for 24 hours, share the result.
import { QUOTE, SIDE, ahead, isId, linkOf, nameOf, points, postUrl } from "../shared/duel.js";
import { rude } from "../shared/names.js";
import { m, onMarket } from "./market.js";
import { play } from "./sound.js";
import { $, api, delta, fill, h, icon, logo, note } from "./util.js";

const KEY = "nb_duels";
const POLL_MS = 12_000;
const s = { hooks: null, picks: [], home: null, rules: null, vs: null, duel: null, shown: 24, busy: false, timer: 0, turn: 0, fresh: null };
const nowSec = () => Date.now() / 1000;

// Duels started here, newest first. Only their ids, only in this browser.
const mine = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]").filter(isId);
  } catch {
    return [];
  }
};
function remember(id) {
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...mine().filter((x) => x !== id)].slice(0, 30)));
  } catch {}
}

// A logo that is already on the screen is moved, not loaded again, when its part is redrawn.
const faces = new Map();
function face(place, c, size) {
  const key = `${place}:${c.token}`;
  if (!faces.has(key)) faces.set(key, h("span.face9", {}, logo(c, size)));
  return faces.get(key);
}

function clockOf(d) {
  if (d.final) return "Final";
  const left = Math.max(0, Math.round(d.ends - nowSec()));
  if (!left) return "Counting the last trades";
  const two = (v) => String(v).padStart(2, "0");
  return `${two(Math.floor(left / 3600))}:${two(Math.floor((left % 3600) / 60))}:${two(left % 60)} left`;
}

// ---------- the boards ----------
// Three by three. `coins` may be short: the rest shows as empty places.
function board(place, coins, { live, tap, wait } = {}) {
  return h(`div.b33${wait ? ".wait33" : ""}`, {}, ...Array.from({ length: SIDE }, (_, i) => {
    const c = coins[i];
    if (!c) return h("span.t33.none33", { "aria-hidden": "true" });
    const inside = [face(place, c, 112), live ? h("small", { text: points(c.change) }) : null];
    const mark = live ? (Math.round(c.change * 1000) > 0 ? "up" : Math.round(c.change * 1000) < 0 ? "down" : null) : null;
    return tap
      ? h("button.t33", { type: "button", style: `--i:${i}`, title: c.symbol, "aria-label": `Take out ${c.symbol}`, onclick: () => tap(c) }, ...inside)
      : h("a.t33", { href: `#coin=${c.token}`, style: `--i:${i}`, title: c.symbol, "aria-label": `${c.symbol}${live ? ` ${points(c.change)}` : ""}`, "data-m": mark }, ...inside);
  }));
}

const side = (cls, name, big, grid) => h(`div.duside.${cls}`, {}, h("h2", { text: name }), big, grid);

// ---------- picking ----------
const foes = () => (s.vs ? s.vs.a : s.rules);

function pool() {
  const seen = new Set();
  const list = [];
  const add = (c, own) => {
    const t = c.symbol.toUpperCase();
    if (seen.has(t) || rude(c.name, c.symbol)) return;
    seen.add(t);
    list.push(own ? { ...c, own } : c);
  };
  if (s.home) add({ ...(m.data?.coins.find((c) => c.token === s.home.token) || s.home) }, true);
  for (const c of m.data?.coins || []) if (c.trades >= 20) add(c);
  return list;
}

function toggle(c) {
  const at = s.picks.findIndex((p) => p.token === c.token);
  if (at >= 0) s.picks.splice(at, 1);
  else if (s.picks.length < SIDE) {
    s.picks.push(c);
    s.fresh = c.token;
    if (s.picks.length === SIDE) play("ok");
  } else return note($("duNote"), "You have nine. Take one out first.");
  drawBuild();
  drawPool();
}

function surprise() {
  const left = pool().filter((c) => !s.picks.some((p) => p.token === c.token));
  while (s.picks.length < SIDE && left.length) s.picks.push(left.splice(Math.floor(Math.random() * left.length), 1)[0]);
  s.fresh = "all";
  play("nine");
  drawBuild();
  drawPool();
}

function drawPool() {
  const q = $("duFind").value.trim().toLowerCase().replace(/^\$/, "");
  const all = pool().filter((c) => !q || c.symbol.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || c.token === q);
  const taken = new Set(s.picks.map((p) => p.token));
  const focus = document.activeElement?.dataset?.token;
  fill($("duList"), ...(all.length
    ? all.slice(0, s.shown).map((c) => h("button.pick9", { type: "button", "data-token": c.token, "aria-pressed": String(taken.has(c.token)), onclick: () => toggle(c) },
        face("p", c, 40),
        h("span.cell", {}, h("b", { text: c.symbol }), c.change == null ? h("small", { text: c.name }) : delta(c.change)),
        h("i.tick9", { "aria-hidden": "true" })))
    : [h("p.sub", { text: m.data ? "No coin in the list fits that." : "Reading the last 24 hours from Robinhood Chain" })]));
  if (focus) $("duList").querySelector(`[data-token="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  $("duMore").hidden = all.length <= s.shown;
}

function drawBuild() {
  const n = s.picks.length;
  const against = foes();
  const said = $("duNote")?.textContent;
  const kind = $("duNote")?.className;
  fill($("duArena"),
    h("div.arena9", {},
      side("a", "Your nine", h("p.sub", { text: `${n} of ${SIDE} picked` }), board("a", s.picks, { tap: toggle })),
      h("b.vs9", { text: "vs", "aria-hidden": "true" }),
      side("b", nameOf(s.vs?.id), h("p.sub", { text: s.vs ? "The nine you answer" : "Today's nine" }), board("b", against || [], { wait: !against }))),
    h("div.go9", {},
      h("button.btn.g", { type: "button", id: "duFill", disabled: s.busy || n === SIDE || !m.data, onclick: surprise, text: n ? "Fill the rest" : "Surprise me" }),
      n ? h("button.btn.g", { type: "button", disabled: s.busy, onclick: () => ((s.picks = []), drawBuild(), drawPool()), text: "Clear" }) : null,
      h("button.btn.w.grow9", { type: "button", id: "duGo", disabled: s.busy || n !== SIDE, onclick: start, text: s.busy ? "Reading the prices" : n === SIDE ? "Start the 24 hours" : `Pick ${SIDE - n} more` })),
    h("p.note", { id: "duNote", role: "status" }));
  if (said) {
    $("duNote").textContent = said;
    $("duNote").className = kind;
  }
  if (s.fresh) {
    const tiles = $("duArena").querySelectorAll(".duside.a .t33:not(.none33)");
    for (const t of s.fresh === "all" ? tiles : [...tiles].slice(-1)) t.classList.add("in33");
    s.fresh = null;
  }
}

async function start() {
  if (s.busy || s.picks.length !== SIDE) return;
  s.busy = true;
  $("duNote").textContent = "";
  drawBuild();
  const { ok, data } = await api("/api/duel", { picks: s.picks.map((c) => c.token), ...(s.vs && { vs: s.vs.id }) });
  s.busy = false;
  if (!ok) {
    drawBuild();
    return note($("duNote"), data.error || "The duel could not start. Try again.", "bad");
  }
  remember(data.duel.id);
  s.duel = data.duel;
  s.picks = [];
  // Drawing the picture now means it is ready when X asks for it.
  new Image().src = `/api/card?id=${data.duel.id}`;
  play("nine");
  location.hash = `duel=${data.duel.id}`;
}

// ---------- one duel ----------
function coinList(d, k) {
  const list = [...d[k]].sort((x, y) => y.change - x.change);
  return h("div", {}, h("h3", { text: nameOf(k === "a" ? d.id : d.vs) }), h("ul.legs9", {}, ...list.map((c) => h("li", {},
    face(`l${k}`, c, 28),
    h("a.cell", { href: `#coin=${c.token}` }, h("b", { text: c.symbol }), h("small", { text: c.name })),
    h("span.cell.c-last", {}, delta(c.change))))));
}

function drawDuel(first) {
  const d = s.duel;
  const own = mine().includes(d.id);
  const lead = ahead(d.score.a, d.score.b);
  const total = (k) => h(`p.big9${lead === k ? ".won" : ""}`, { text: points(d.score[k]) });
  const push = Math.max(-44, Math.min(44, (d.score.a - d.score.b) * 300));
  $("duTitle").textContent = `${nameOf(d.id)} vs ${nameOf(d.vs)}`;
  $("duSub").textContent = d.final
    ? lead ? `${nameOf(lead === "a" ? d.id : d.vs)} won, 24 hours after the start.` : "A draw after 24 hours."
    : d.now < d.at + 120 ? "Just started. Every coin counts from its price at the start."
      : lead ? `${nameOf(lead === "a" ? d.id : d.vs)} ${lead === "b" && !d.vs ? "lead" : "leads"} right now.` : "Level right now.";
  const share = h(`a.btn.${own ? "w" : "g"}.grow9`, { href: postUrl(d), target: "_blank", rel: "noopener" }, icon("x"), QUOTE ? "Quote it on X" : "Post it on X");
  const answer = h(`a.btn.${own ? "g" : "w"}.grow9`, { href: `#answer=${d.id}`, text: "Answer with your nine" });
  const copy = h("button.btn.g", { type: "button", text: "Copy the link", onclick: async () => {
    try {
      await navigator.clipboard.writeText(linkOf(d.id, location.origin));
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Copy it from the address bar";
    }
    setTimeout(() => (copy.textContent = "Copy the link"), 2200);
  } });
  fill($("duArena"),
    h("div.arena9", { "data-live": "" },
      side("a", nameOf(d.id), total("a"), board("a", d.a, { live: true })),
      h("b.vs9", { text: "vs", "aria-hidden": "true" }),
      side("b", nameOf(d.vs), total("b"), board("b", d.b, { live: true }))),
    h("div.tug9", { style: `--p:${50 + push}%`, "aria-hidden": "true" }, h("i"), h("b")),
    h("p.left9", { id: "duLeft", role: "timer", text: clockOf(d) }),
    h("div.go9", {}, ...(own ? [share, answer] : [answer, share]), copy, h("a.btn.g", { href: `/api/card?id=${d.id}&score=1`, download: `9box-${nameOf(d.id).toLowerCase().replace(" ", "-")}.jpg`, text: "Save a picture" })),
    d.vs ? h("p.sub", {}, "This nine answers ", h("a.in9", { href: `#duel=${d.vs}`, text: nameOf(d.vs) }), ". Both count from the moment of the answer.") : null);
  if (first) $("duArena").querySelectorAll(".t33").forEach((t) => t.classList.add("in33"));
  const c = $("duCoins");
  c.hidden = false;
  fill(c, h("header.ch", {}, h("h2", { text: "Coin by coin" }), h("p.sub", { text: `In ETH, since block ${d.block.toLocaleString("en-US")}${d.final ? `, up to block ${d.endBlock.toLocaleString("en-US")}` : ""}` })), h("div.both9", {}, coinList(d, "a"), coinList(d, "b")));
}

async function readDuel(id, turn) {
  const { ok, status, data } = await api(`/api/duel?id=${id}`);
  if (turn !== s.turn) return;
  if (ok && data.duel) {
    const first = s.duel?.id !== id || !$("duArena").querySelector("[data-live]");
    const ended = !first && data.duel.final && !s.duel.final;
    s.duel = data.duel;
    drawDuel(first);
    if (ended) play("nine");
  } else if (status === 404) return gone();
  else if (s.duel?.id !== id) $("duSub").textContent = data.error || "This duel could not be read right now. Trying again shortly.";
  if (!s.duel?.final) s.timer = setTimeout(() => (document.hidden ? (s.timer = setTimeout(() => readDuel(id, turn), POLL_MS)) : readDuel(id, turn)), POLL_MS);
}

function gone() {
  $("duTitle").textContent = "Duel";
  $("duSub").textContent = "";
  fill($("duArena"), h("p", { text: "There is no duel at this address." }), h("div.go9", {}, h("a.btn.w", { href: "#duel", text: "Start one" })));
}

// ---------- the lists on the side ----------
const row = (place) => (d) => {
  const lead = ahead(d.score.a, d.score.b);
  const part = (k, id) => h(`span.dr9${lead === k ? ".won" : ""}`, {}, h("b", { text: nameOf(id) }), h("em", { text: points(d.score[k]) }));
  return h("a.duelrow", { href: `#duel=${d.id}` },
    h("span.mini33", { "aria-hidden": "true" }, ...d.a.map((c) => face(`r${place}${d.id}`, c, 14))),
    h("span.dr99", {}, part("a", d.id), part("b", d.vs)),
    h("small", { text: d.final ? "Final" : `${Math.max(1, Math.ceil((d.ends - nowSec()) / 3600))}h left` }));
};

async function drawBoards() {
  const own = mine().slice(0, 6);
  const [all, ...my] = await Promise.all([api("/api/duel"), ...own.map((id) => api(`/api/duel?id=${id}`))]);
  if (s.hooks.view() !== "duel") return;
  const list = all.ok ? all.data.duels : [];
  if (all.ok || !$("duBoard").children.length) fill($("duBoard"), ...(list.length ? list.slice(0, 8).map(row("all")) : [h("p.sub", { text: all.ok ? "No duel yet. Yours can be the first." : "The duels could not be read right now." })]));
  const got = my.filter((r) => r.ok).map((r) => r.data.duel).filter(Boolean);
  $("duMine").hidden = !got.length;
  fill($("duMineList"), ...got.map(row("own")));
}

// ---------- the screen ----------
export async function openDuel(at) {
  const turn = ++s.turn;
  clearTimeout(s.timer);
  const watching = !!at && !at.answer;
  $("duPick").hidden = watching;
  $("duCoins").hidden = !watching || s.duel?.id !== at.id;
  drawBoards();
  if (watching) {
    if (s.duel?.id === at.id) drawDuel(true);
    else {
      $("duTitle").textContent = `${nameOf(at.id)}`;
      $("duSub").textContent = "Reading the prices from Robinhood Chain";
      fill($("duArena"), h("div.arena9", {}, side("a", nameOf(at.id), h("p.big9", { text: "…" }), board("a", [], { wait: true })), h("b.vs9", { text: "vs", "aria-hidden": "true" }), side("b", "…", h("p.big9", { text: "…" }), board("b", [], { wait: true }))));
    }
    return readDuel(at.id, turn);
  }
  s.duel = null;
  s.vs = null;
  $("duTitle").textContent = "Duel";
  $("duSub").textContent = "Nine coins against nine others for 24 hours. No money, only the score.";
  if (at?.answer) {
    const { ok, status, data } = await api(`/api/duel?id=${at.id}`);
    if (turn !== s.turn) return;
    if (status === 404) return gone();
    if (!ok) return ($("duSub").textContent = data.error || "That duel could not be read right now. Reload to try again.");
    s.vs = data.duel;
    $("duTitle").textContent = `Answer ${nameOf(at.id)}`;
    $("duSub").textContent = `Your nine against ${nameOf(at.id)} for 24 hours. Both start from the price they have when you begin.`;
  }
  drawBuild();
  drawPool();
  if (!s.home || !s.rules) {
    const { ok, data } = await api("/api/nine");
    if (!ok) return;
    s.home = data.home;
    s.rules = data.picks;
    if (turn !== s.turn) return;
    drawBuild();
    drawPool();
  }
}

export function startDuel(hooks) {
  s.hooks = hooks;
  let typing;
  $("duFind").addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(drawPool, 120);
  });
  $("duMore").addEventListener("click", () => ((s.shown += 24), drawPool()));
  onMarket(() => {
    if (hooks.view() !== "duel" || $("duPick").hidden || $("duList").querySelector(".pick9")) return;
    drawBuild();
    drawPool();
  });
  setInterval(() => {
    const left = $("duLeft");
    if (left && s.duel && hooks.view() === "duel") left.textContent = clockOf(s.duel);
  }, 1000);
}
