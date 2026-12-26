// The Terminal and Coin screens: Pons data from /api/market and /api/coin, refreshed while visible.
import { rude } from "../shared/names.js";
import { BoxField } from "./boxes.js";
import { chart } from "./charts.js";
import { $, age, api, clock, count, dayClock, delta, fill, h, jump, logo, money, num, pct, short, spark } from "./util.js";

const POLL_MS = 12_000;
export const m = { data: null, coin: null, sort: "vol", shown: 12 };
const listeners = new Set();
export const onMarket = (fn) => (listeners.add(fn), m.data && fn(m.data));
let hooks = { ask() {}, explorer: "" };
let field;
let seen = new Set();
let queue = [];
let fails = 0;

const rate = () => m.data?.ethUsd || m.coin?.ethUsd || null;
const nowSec = () => Date.now() / 1000;

// ---------- loading ----------
let loading = null;
export function loadMarket() {
  loading ??= (async () => {
    const { ok, data } = await api("/api/market");
    if (!ok) {
      fails++;
      $("pulse").className = "pulse bad";
      $("pulseText").textContent = m.data ? "Robinhood Chain is not answering. Showing the last numbers." : "Robinhood Chain could not be read. Trying again.";
      return;
    }
    fails = 0;
    if (m.data && data.block < m.data.block) return; // an older cached copy
    const first = !m.data;
    m.data = data;
    // Trades that arrived since the last look are played back over the next few seconds.
    const news = first ? [] : data.tape.filter((t) => !seen.has(t.id)).reverse();
    data.tape.forEach((t) => seen.add(t.id));
    if (seen.size > 2000) seen = new Set(data.tape.map((t) => t.id));
    queue.push(...news.slice(-30));
    listeners.forEach((fn) => fn(data));
    if (first) $("tape").replaceChildren(...data.tape.slice(0, 40).map(tapeRow));
    drawTerminal(first);
  })().finally(() => (loading = null));
  return loading;
}

let poll;
function schedule() {
  clearTimeout(poll);
  // A copy the CDN kept while nobody was looking is replaced quickly.
  const stale = m.data && nowSec() - m.data.at > 90;
  poll = setTimeout(async () => {
    if (!document.hidden) await Promise.all([loadMarket(), m.coin && hooks.view() === "coin" ? refreshCoin() : null]);
    schedule();
  }, fails ? 5_000 : stale || !m.data ? 3_000 : POLL_MS);
}

function playQueue() {
  const t = queue.shift();
  if (t && !document.hidden) {
    const list = $("tape");
    const row = tapeRow(t);
    row.classList.add("in", t.buy ? "buy" : "sell");
    list.prepend(row);
    while (list.children.length > 40) list.lastChild.remove();
    field?.trade(t.token, t.buy, t.eth);
  }
  setTimeout(playQueue, queue.length > 12 ? 220 : 350 + Math.random() * 900);
}

function tickAges() {
  for (const e of document.querySelectorAll("[data-t]")) e.textContent = age(nowSec() - Number(e.dataset.t));
  if (m.data && !fails) {
    $("pulse").className = "pulse ok";
    $("pulseText").textContent = `Block ${m.data.block.toLocaleString("en-US")}, ${age(nowSec() - m.data.at)} ago`;
  }
}

// ---------- terminal ----------
export function tile(label, value, sub) {
  return h("div.kpi.gl", {}, h("span.k", { text: label }), h("b", { text: value }), sub ? h("small", {}, sub) : null);
}

function tapeRow(t) {
  return h("li", {}, h("a", { href: `#coin=${t.token}` },
    h("span.side", { "data-s": t.buy ? "buy" : "sell", text: t.buy ? "Buy" : "Sell" }),
    h("b", { text: t.symbol }),
    h("span.amt9", { text: money(t.eth, rate()) }),
    h("time", { "data-t": t.t, text: age(nowSec() - t.t) })));
}

const SORTS = {
  vol: (d) => d.coins,
  new: (d) => d.fresh,
  // Movers need some trading behind them, or one tiny trade would top the list.
  up: (d) => moved(d).filter((c) => c.change > 0).sort((a, b) => b.change - a.change),
  down: (d) => moved(d).filter((c) => c.change < 0).sort((a, b) => a.change - b.change),
  fees: (d) => d.coins.filter((c) => c.fees > 0).sort((a, b) => b.fees - a.fees),
};
const moved = (d) => d.coins.filter((c) => c.trades >= 20);

function coinRow(c) {
  const last = m.sort === "new" ? h("span.cell.c-last", {}, h("time", { "data-t": c.launchedAt, text: age(nowSec() - c.launchedAt) }), h("small", { text: "old" }))
    : m.sort === "fees" ? h("span.cell.c-last", {}, h("b", { text: money(c.fees, rate()) }), h("small", { text: "creator fees" }))
    : h("span.cell.c-last", {}, h("b", { text: money(c.vol, rate()) }), h("small", { text: `${count(c.trades)} trades` }));
  return h("a.row9", { href: `#coin=${c.token}` },
    logo(c, 38),
    h("span.cell.c-name", {}, h("b", { text: c.symbol }), h("small", { text: c.name })),
    spark(c.spark),
    h("span.cell.c-cap", {}, h("b", { text: money(c.mcap, rate()) }), delta(c.change)),
    last);
}

function drawRows() {
  const list = SORTS[m.sort](m.data);
  $("rows").replaceChildren(...(list.length ? list.slice(0, m.shown).map(coinRow) : [h("p.sub", { text: "No coin fits this list in the last 24 hours." })]));
  $("moreRows").hidden = list.length <= m.shown;
}

function drawTicker(d) {
  const item = (c, twin) => h("a", { href: `#coin=${c.token}`, tabindex: twin ? "-1" : null, "aria-hidden": twin ? "true" : null }, h("b", { text: c.symbol }), h("span", { text: money(c.mcap, d.ethUsd) }), delta(c.change));
  const top = d.coins.filter((c) => !rude(c.name, c.symbol)).slice(0, 24);
  $("tickRun").replaceChildren(...top.map((c) => item(c)), ...top.map((c) => item(c, true)));
  $("tickRun").style.animationDuration = `${top.length * 3.4}s`;
  $("ticker").hidden = !top.length;
}

function drawTerminal(first) {
  const d = m.data;
  const r = d.ethUsd;
  const t = d.totals;
  $("kpis").replaceChildren(
    tile("Volume, 24h", money(t.vol, r), `${num(t.vol)} ETH`),
    tile("Trades, 24h", count(t.trades), `${Math.round((t.buys / Math.max(1, t.trades)) * 100)}% buys`),
    tile("New coins, 24h", count(t.launches), `${count(t.coins)} coins traded`),
    tile("Paid to creators, 24h", money(t.fees, r), `${num(t.fees)} ETH`),
    tile("ETH", r ? `$${Math.round(r).toLocaleString("en-US")}` : "No price", "Lower of two exchanges"),
  );
  if (first || !drawTerminal.tick || Date.now() - drawTerminal.tick > 60_000) {
    drawTerminal.tick = Date.now();
    drawTicker(d);
  }
  $("fieldWait").hidden = true;
  field.set(d.coins);
  drawRows();
  $("volUnit").textContent = r ? "US dollars at the current ETH price" : "ETH";
  chart($("volChart"), {
    kind: "columns", height: 170, label: "Trading volume per hour over the last 24 hours",
    data: d.hours.map((x) => ({ ...x, y: r ? x.vol * r : x.vol })),
    x: (x) => (x.t ? `${clock(x.t)} to ${clock(x.t + 3600)}` : ""), xTick: (x) => clock(x.t),
    y: (v) => (r ? `$${num(v)}` : num(v)),
    rows: (x) => [[money(x.vol || 0, r), "volume"], [count(x.trades || 0), "trades"]],
    names: ["Hour"],
  });
  chart($("launchChart"), {
    kind: "columns", whole: true, height: 130, label: "Coins launched per hour over the last 24 hours",
    data: d.hours.map((x) => ({ ...x, y: x.launches })),
    x: (x) => (x.t ? `${clock(x.t)} to ${clock(x.t + 3600)}` : ""), xTick: (x) => clock(x.t), y: (v) => String(Math.round(v)),
    rows: (x) => [[count(x.launches || 0), "launches"]],
    names: ["Hour"],
  });
  tickAges();
}

// ---------- command line ----------
const everyCoin = () => [...new Map([...m.data.coins, ...m.data.fresh].map((c) => [c.token, c])).values()];
let picks = [];
let pickAt = -1;

function suggest() {
  const q = $("cmdIn").value.trim().toLowerCase().replace(/^\$/, "");
  const isAddr = /^0x[0-9a-f]{40}$/.test(q);
  picks = !m.data || !q || q.split(" ").length > 3 ? [] : isAddr ? [] : everyCoin()
    .map((c) => {
      const s = c.symbol.toLowerCase();
      const n = c.name.toLowerCase();
      return [s === q ? 3 : s.startsWith(q) ? 2 : n.startsWith(q) ? 1.5 : n.includes(q) || s.includes(q) ? 1 : 0, c];
    })
    .filter(([w]) => w).sort((a, b) => b[0] - a[0] || b[1].vol - a[1].vol).slice(0, 6).map(([, c]) => c);
  pickAt = -1;
  drawPicks();
}
function drawPicks() {
  const list = $("cmdList");
  list.hidden = !picks.length;
  $("cmdIn").setAttribute("aria-expanded", String(!!picks.length));
  list.replaceChildren(...picks.map((c, i) => h("li", { role: "option", "aria-selected": String(i === pickAt), onpointerdown: (e) => (e.preventDefault(), go(c.token)) }, logo(c, 28), h("b", { text: c.symbol }), h("span", { text: c.name }), h("small", { text: money(c.mcap, rate()) }))));
}
function go(token) {
  $("cmdIn").value = "";
  suggest();
  location.hash = `coin=${token}`;
}

// ---------- one coin ----------
export async function openCoin(token) {
  if (m.coin?.token !== token) {
    m.coin = null;
    const known = m.data && everyCoin().find((c) => c.token === token);
    $("coinBody").replaceChildren(h("p.wait", { text: known ? `Reading ${known.symbol} from Robinhood Chain` : "Reading this coin from Robinhood Chain" }));
    $("coinRail").querySelector(".trades")?.remove();
  }
  const { ok, data } = await api(`/api/coin?token=${token}`);
  if (hooks.view() !== "coin" || location.hash !== `#coin=${token}`) return null;
  if (!ok) {
    $("coinBody").replaceChildren(h("section.card.gl", {}, h("h1", { text: "Coin not shown" }), h("p.sub", { text: data.error || "This coin could not be read." }), h("a.btn.g", { href: "#terminal", text: "Back to the terminal" })));
    return null;
  }
  m.coin = data;
  drawCoin(true);
  return data;
}
async function refreshCoin() {
  const { ok, data } = await api(`/api/coin?token=${m.coin.token}`);
  if (ok && m.coin?.token === data.token && data.at >= m.coin.at) {
    m.coin = data;
    drawCoin(false);
  }
}

// The market cap chart, shared with the agent screen.
export function capChart(box, c, height = 260) {
  const r = c.ethUsd;
  const many = c.at - (c.chart.points[0]?.t || c.at) > 36 * 3600;
  chart(box, {
    kind: "area", height, label: `Market cap of ${c.symbol} over time`,
    data: c.chart.points.map((p) => ({ ...p, y: p.c * c.supply * (r || 1) })),
    x: (p) => (p.t ? dayClock(p.t) : ""),
    xTick: (p) => (many ? new Date(p.t * 1000).toLocaleDateString([], { month: "short", day: "numeric" }) : clock(p.t)),
    y: (v) => (r ? `$${num(v)}` : num(v)),
    rows: (p) => [[money((p.c || 0) * c.supply, r), "market cap"], [money(p.vol || 0, r), "volume"], [count(p.n || 0), "trades"]],
  });
}

function drawCoin(fresh) {
  const c = m.coin;
  const r = c.ethUsd;
  const body = $("coinBody");
  if (fresh) {
    body.replaceChildren(
      h("div.c-head", {}, h("span#cLogo"), h("div.c-title", {}, h("h1", { id: "cName" }), h("p.sub", { id: "cSym" })), h("div.c-price", { id: "cPrice" }), jump("Ask Claude")),
      h("div.kpis.four", { id: "cKpis" }),
      h("section.card.gl", {}, h("header.ch", {}, h("h2", { text: "Market cap" }), h("p.sub", { id: "cSpan" })), h("div", { id: "cCap" })),
      h("section.card.gl", {}, h("header.ch", {}, h("h2", { text: "Volume" }), h("p.sub", { id: "cVolSpan" })), h("div", { id: "cVol" })),
      h("section.card.gl", { id: "cFacts" }),
    );
    body.querySelector(".c-head").firstChild.replaceWith(logo(c, 60));
    $("coinRail").querySelector(".trades")?.remove();
    $("coinRail").append(h("section.card.gl.trades", {}, h("header.ch", {}, h("h2", { text: "Trades" }), h("p.sub", { text: "Newest first" })), h("ol.tape", { id: "cTape" })));
  }
  $("cName").textContent = c.name;
  $("cSym").textContent = `$${c.symbol}`;
  $("cPrice").replaceChildren(h("b", { text: money(c.price, r) }), delta(c.change));
  $("cKpis").replaceChildren(
    tile("Market cap", money(c.mcap, r), `${num(c.supply)} coins`),
    tile("Volume, 24h", money(c.day.vol, r), `${count(c.day.trades)} trades, ${c.day.trades ? Math.round((c.day.buys / c.day.trades) * 100) : 0}% buys`),
    tile("Paid to creator", money(c.fees.paid, r), `in ${count(c.fees.sweeps)} payout${c.fees.sweeps === 1 ? "" : "s"}`),
    tile("Waiting for creator", money(c.fees.waiting, r), "until the next payout"),
  );
  const mins = c.chart.size / 60;
  const step = mins >= 60 ? (mins === 60 ? "1 hour" : `${mins / 60} hours`) : mins === 1 ? "1 minute" : `${mins} minutes`;
  const span = c.launchedAt && c.at - c.launchedAt < 7 * 86_400 ? "since launch" : "last 7 days";
  $("cSpan").textContent = `${span[0].toUpperCase()}${span.slice(1)}${r ? ", at the current ETH price" : ", in ETH"}`;
  $("cVolSpan").textContent = `Each bar is ${step}, ${span}`;
  capChart($("cCap"), c);
  chart($("cVol"), {
    kind: "columns", height: 130, empty: "No trades in this time.", label: `Volume of ${c.symbol} over time`,
    data: c.chart.points.map((p) => ({ ...p, y: p.vol * (r || 1) })),
    x: (p) => (p.t ? dayClock(p.t) : ""), xTick: (p) => clock(p.t), y: (v) => (r ? `$${num(v)}` : num(v)),
    rows: (p) => [[money(p.vol || 0, r), "volume"], [count(p.n || 0), "trades"]],
  });
  const ex = hooks.explorer();
  const link = (path, text) => h("a", { href: `${ex}/${path}`, target: "_blank", rel: "noopener", text });
  fill($("cFacts"),
    h("header.ch", {}, h("h2", { text: "About" })),
    c.description ? h("p.said", { text: c.description }) : null,
    c.description ? h("p.sub", { text: "Written by the coin's creator. 9box.run has not checked it." }) : null,
    h("dl", {},
      ...[["Launched", c.launchedAt ? dayClock(c.launchedAt) : "Over three months ago"],
        ["Creator", link(`address/${c.creator}`, short(c.creator))],
        ["Contract", link(`token/${c.token}`, short(c.token))],
        ["Trade fee", `${c.feeBps / 100}%, ${c.creatorShareBps / 100}% of it to the creator`],
        ["Creator tax", c.taxBps ? `${c.taxBps / 100}% on top` : "None"]].flatMap(([k, v]) => [h("dt", { text: k }), h("dd", {}, v)])),
    h("div.acts", {}, h("a.btn.w", { href: c.tradeUrl, target: "_blank", rel: "noopener", text: "Trade on Pons" })),
  );
  $("cTape").replaceChildren(...(c.tape.length ? c.tape.map((t) => h("li", {}, h("a", { href: `${ex}/tx/${t.tx}`, target: "_blank", rel: "noopener" },
    h("span.side", { "data-s": t.buy ? "buy" : "sell", text: t.buy ? "Buy" : "Sell" }), h("b", { text: num(t.coins) }), h("span.amt9", { text: money(t.eth, r) }), h("time", { "data-t": t.t, text: age(nowSec() - t.t) })))) : [h("li.sub", { text: "No trades in the last 7 days." })]));
}

// ---------- start ----------
export function startMarket(h9) {
  hooks = h9;
  $("kpis").replaceChildren(...["Volume, 24h", "Trades, 24h", "New coins, 24h", "Paid to creators, 24h", "ETH"].map((t) => {
    const k = tile(t, "\u00a0", "\u00a0");
    k.classList.add("sk");
    return k;
  }));
  $("rows").replaceChildren(...Array.from({ length: 8 }, () => h("div.row9.sk")));
  $("tape").replaceChildren(...Array.from({ length: 12 }, () => h("li.sk")));
  const tip = $("fieldTip");
  field = new BoxField($("field"), {
    onpick: (c) => (location.hash = `coin=${c.token}`),
    label: (c) => money(c.vol, rate()),
    tip: (c, x, y, w) => {
      tip.hidden = !c;
      if (!c) return;
      tip.replaceChildren(h("small", { text: `${c.name} $${c.symbol}` }), h("div", {}, h("b", { text: money(c.vol, rate()) }), h("span", { text: "volume, 24h" })), h("div", {}, h("b", { text: money(c.mcap, rate()) }), h("span", { text: "market cap" })), h("div", {}, h("b", { text: pct(c.change) }), h("span", { text: "24h" })));
      tip.style.left = `${Math.max(0, Math.min(w - tip.offsetWidth, x + 14))}px`;
      tip.style.top = `${Math.max(0, y - tip.offsetHeight - 12)}px`;
    },
  });
  $("seg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    m.sort = b.dataset.s;
    m.shown = 12;
    for (const x of $("seg").children) x.setAttribute("aria-pressed", String(x === b));
    if (m.data) drawRows();
  });
  $("moreRows").onclick = () => ((m.shown += 20), drawRows());
  $("chips").replaceChildren(...["What moved most today?", "Which new coins have real trading?", "Where are creator fees highest?"].map((q) => h("button.chip", { type: "button", text: q, onclick: () => hooks.ask(q) })));

  const input = $("cmdIn");
  input.addEventListener("input", suggest);
  input.addEventListener("blur", () => setTimeout(() => ($("cmdList").hidden = true), 120));
  input.addEventListener("focus", drawPicks);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return (picks = []), drawPicks();
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d || !picks.length) return;
    e.preventDefault();
    pickAt = (pickAt + d + picks.length + 1) % (picks.length + 1);
    if (pickAt === picks.length) pickAt = -1;
    drawPicks();
  });
  $("cmd").onsubmit = (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return input.focus();
    const addr = /^0x[0-9a-fA-F]{40}$/.test(q) ? q.toLowerCase() : null;
    const exact = picks.find((c) => c.symbol.toLowerCase() === q.toLowerCase().replace(/^\$/, ""));
    if (addr || pickAt >= 0 || exact) return go(addr || (picks[pickAt] || exact).token);
    input.value = "";
    suggest();
    hooks.ask(q);
  };
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    e.preventDefault();
    if (hooks.view() !== "terminal") location.hash = "terminal";
    setTimeout(() => input.focus(), 50);
  });
  document.addEventListener("visibilitychange", () => !document.hidden && m.data && nowSec() - m.data.at > 15 && loadMarket());

  loadMarket().then(schedule);
  playQueue();
  setInterval(tickAges, 5_000);
}
