// The Nine screen: the nine picks as a three by three grid of boxes, and, once $9BOX is set, the
// panel that buys all of them with $9BOX in one transaction from the visitor's own wallet.
import { formatEther, parseEther, toHex } from "viem";
import { HOLD, HOME_BPS, HOME_MAX_BPS, MAX_WEI, MIN_WEI, balanceOf, buildBuy, minOut, received, split } from "../shared/basket.js";
import { play } from "./sound.js";
import { $, age, api, count, delta, fill, h, icon, logo, money, note, num, sleep, spark } from "./util.js";

const HOME_STEP = 500; // 5% a press
const AMOUNTS = ["0.05", "0.1", "0.25", "0.5"];
const SLIPS = [300, 500, 1000];
const s = { hooks: null, data: null, at: 0, weights: new Map(), homeBps: HOME_BPS, slip: 500, quote: null, asked: 0, busy: false, timer: 0, held: null };
const nowSec = () => Date.now() / 1000;
// An ETH amount without needless zeros.
const eth = (wei) => String(Number(Number(formatEther(wei)).toPrecision(4)));
const whole = (v) => (v / 10n ** 18n).toLocaleString("en-US");
const pc = (v) => `${Number(v.toFixed(1))}%`;
const weights = () => s.data.picks.map((c) => s.weights.get(c.token) ?? 1);
const share = (i) => {
  const w = weights();
  const total = w.reduce((a, b) => a + b, 0);
  return total ? ((100 - s.homeBps / 100) * w[i]) / total : 0;
};

function amount() {
  try {
    const wei = parseEther($("nineAmt").value.trim().replace(",", "."));
    return wei > 0n ? wei : null;
  } catch {
    return null;
  }
}

// ---------- the boxes ----------
function box(c, i) {
  const w = s.weights.get(c.token) ?? 1;
  const step = (d) => () => {
    s.weights.set(c.token, Math.min(5, Math.max(0, w + d)));
    drawBoxes();
    ask();
  };
  return h("article.box9.gl", { "data-off": w ? null : "", "data-token": c.token, style: `--i:${i}` },
    h("a.b9-top", { href: `#coin=${c.token}` }, logo(c, 44), h("span.cell", {}, h("b", { text: c.symbol }), h("small", { text: c.name })), h("i.b9-rank", { text: String(i + 1), "aria-label": `Number ${i + 1}` })),
    h("div.b9-mid", {}, h("span.cell", {}, h("b", { text: money(c.mcap, s.data.ethUsd) }), delta(c.change)), spark(c.spark, 96, 34)),
    h("div.b9-facts", {},
      h("div", {}, h("small", { text: "Volume" }), h("b", { text: money(c.vol, s.data.ethUsd) })),
      h("div", {}, h("small", { text: "Trades" }), h("b", { text: count(c.trades) })),
      h("div", {}, h("small", { text: "Exit cost" }), h("b", { text: pc(c.cost * 100) }))),
    s.data.home ? h("div.b9-share", {},
      h("button.b9-step", { type: "button", "aria-label": `Less ${c.symbol}`, disabled: w === 0, onclick: step(-1), text: "−" }),
      h("b", { text: w ? pc(share(i)) : "Left out" }),
      h("button.b9-step", { type: "button", "aria-label": `More ${c.symbol}`, disabled: w === 5, onclick: step(1), text: "+" })) : null);
}

// The buyer can raise the $9BOX share, never take it under the floor.
const homeStep = (d) => () => {
  s.homeBps = Math.min(HOME_MAX_BPS, Math.max(HOME_BPS, s.homeBps + d));
  drawBoxes();
  ask();
};

function drawBoxes() {
  const d = s.data;
  const focus = document.activeElement?.getAttribute?.("aria-label");
  $("nineGrid").replaceChildren(...d.picks.map(box));
  if (focus) document.querySelector(`#nineGrid [aria-label="${CSS.escape(focus)}"]`)?.focus();
  fill($("nineHome"), d.home ? h("div.home9", {},
    logo(d.home, 48),
    h("span.cell", {}, h("b", { text: `$${d.home.symbol}` }), h("small", {}, icon("i-lock"), `At least ${HOME_BPS / 100}% of every buy`)),
    h("div.b9-share", {},
      h("button.b9-step", { type: "button", "aria-label": "Less $9BOX", disabled: s.homeBps <= HOME_BPS, onclick: homeStep(-HOME_STEP), text: "−" }),
      h("b", { text: pc(s.homeBps / 100) }),
      h("button.b9-step", { type: "button", "aria-label": "More $9BOX", disabled: s.homeBps >= HOME_MAX_BPS, onclick: homeStep(HOME_STEP), text: "+" }))) : null);
  if (focus) document.querySelector(`#nineHome [aria-label="${CSS.escape(focus)}"]`)?.focus();
  $("nineWhen").textContent = d.picks.length ? `${d.passed} of the ${d.looked} most traded coins pass every rule. Read ${age(nowSec() - d.at)} ago.` : "No coin passes every rule right now.";
  $("nineBuy").hidden = $("nineJump").hidden = !d.home || !d.picks.length;
  drawPlan();
}

// ---------- the plan ----------
function legs() {
  const wei = amount();
  if (!wei || !s.data?.home) return null;
  const w = weights();
  if (!w.some(Boolean)) return null;
  const { home, parts } = split(wei, w, s.homeBps);
  return [{ ...s.data.home, wei: home, own: true }, ...s.data.picks.map((c, i) => ({ ...c, wei: parts[i] }))].filter((l) => l.wei > 0n);
}

const priced = (l) => s.quote?.key === keyOf(legs()) && s.quote.legs.find((q) => q.token === l.token);
const keyOf = (list) => list?.map((l) => `${l.token}:${l.wei}`).join(",") || "";

function drawPlan() {
  if (!s.data?.home) return;
  const wei = amount();
  const list = legs();
  const rate = s.data.ethUsd;
  $("nineUsd").textContent = wei && rate ? `About $${num(Number(formatEther(wei)) * rate)}` : "";
  for (const b of $("nineAmts").children) b.setAttribute("aria-pressed", String(b.dataset.v === $("nineAmt").value.trim()));
  fill($("nineBar"), ...(list || []).map((l) => h(`i${l.own ? ".own" : ""}`, { style: `flex:${Number((l.wei * 10_000n) / wei)}`, title: `${l.symbol} ${pc(Number((l.wei * 10_000n) / wei) / 100)}` })));
  fill($("nineLegs"), ...(list || []).map((l) => {
    const q = priced(l);
    const out = q?.out ? BigInt(q.out) : null;
    return h(`li${l.own ? ".own" : ""}`, {},
      logo(l, 28),
      h("span.cell", {}, h("b", { text: l.symbol }), h("small", { text: `${eth(l.wei)} ETH` })),
      h("span.cell.c-last", {},
        h("b", { text: out ? num(Number(formatEther(out))) : q ? "No price" : "…" }),
        h("small", { text: out ? `at least ${num(Number(formatEther(minOut(out, s.slip))))}` : "" })));
  }));
  const worst = list?.map((l) => ({ l, q: priced(l) })).filter((x) => x.q?.move > 0.1).sort((a, b) => b.q.move - a.q.move)[0];
  $("nineWarn").textContent = worst ? `This amount moves the price of ${worst.l.symbol} by ${pc(worst.q.move * 100)}. A smaller buy gets a better price.` : "";
  const btn = $("nineGo");
  const short = s.held != null && s.held < HOLD;
  const early = short ? `Hold ${whole(HOLD)} $9BOX to buy` : !wei ? "Enter an amount" : wei < MIN_WEI ? "At least 0.01 ETH" : wei > MAX_WEI ? "At most 5 ETH" : !list ? "Pick at least one coin" : "";
  btn.textContent = s.busy ? "Working" : early || `Buy ${list.length} coins for ${eth(wei)} ETH`;
  btn.disabled = s.busy || !!early;
  drawHold();
}

// Buying the nine takes 100,000 $9BOX in the wallet. A wallet that is short can get the rest here.
function drawHold() {
  const has = s.held;
  const ok = has != null && has >= HOLD;
  const box = $("nineHold");
  box.dataset.ok = ok ? "" : "no";
  fill(box,
    icon("i-lock"),
    h("p", { text: has == null ? `Buying here takes ${whole(HOLD)} $9BOX in your wallet.` : ok ? `Your wallet holds ${whole(has)} $9BOX, so you can buy.` : `Your wallet holds ${whole(has)} of the ${whole(HOLD)} $9BOX it takes to buy here.` }),
    has == null || ok ? null : h("i.hold-bar", { "aria-hidden": "true" }, h("i", { style: `width:${Number((has * 100n) / HOLD)}%` })),
    has == null || ok ? null : h("button.btn.g.full", { type: "button", disabled: s.busy, onclick: topUp, text: `Get the missing ${whole(HOLD - has + 10n ** 18n - 1n)} $9BOX` }));
}

async function quote() {
  const list = legs();
  if (!list) return null;
  const key = keyOf(list);
  const id = ++s.asked;
  const { ok, data } = await api(`/api/quote?legs=${key}`);
  if (id !== s.asked) return null;
  if (!ok) {
    if (!s.busy) note($("nineNote"), data.error || "Prices could not be read right now.", "");
    return null;
  }
  s.quote = { key, legs: data.legs, at: Date.now() };
  drawPlan();
  return s.quote;
}
function ask() {
  drawPlan();
  clearTimeout(s.timer);
  s.timer = setTimeout(quote, 300);
}

// ---------- buying ----------
async function buy(ev) {
  ev.preventDefault();
  if (s.busy) return;
  const out = $("nineNote");
  const seen = s.quote;
  s.busy = true;
  drawPlan();
  try {
    const provider = await s.hooks.pickProvider();
    if (!provider) throw new Error("No wallet found in this browser. On a phone, open 9box.run in your wallet app's browser.");
    note(out, "Connecting to your wallet.");
    const from = await connect(provider);
    if (s.held < HOLD) return note(out, "");
    note(out, "Reading fresh prices.");
    const list = legs();
    const q = await quote();
    if (!q) throw new Error("Prices could not be read right now. Try again.");
    const plan = list.map((l) => {
      const p = q.legs.find((x) => x.token === l.token);
      if (!p?.out) throw new Error(`${l.symbol} can't be bought at this size right now. Leave it out or use a smaller amount.`);
      const before = seen?.key === q.key && seen.legs.find((x) => x.token === l.token)?.out;
      if (before && BigInt(p.out) < minOut(BigInt(before), s.slip)) throw new Error(`The price of ${l.symbol} just moved. Check the new amounts, then buy again.`);
      return { token: l.token, hook: p.hook, wei: l.wei, min: minOut(BigInt(p.out), s.slip) };
    });
    const tx = buildBuy({ to: from, home: plan[0], coins: plan.slice(1), deadline: Math.floor(nowSec()) + 600 });
    const { hash, receipt } = await send(provider, from, tx);
    finish(list, received(receipt.logs, from), hash);
    s.held = await balanceOf(provider, s.data.home.token, from).catch(() => s.held);
  } catch (e) {
    note(out, s.hooks.walletError(e, "The buy did not go through."), "bad");
  } finally {
    s.busy = false;
    drawPlan();
  }
}

// Connects the wallet and reads how much $9BOX it holds.
async function connect(provider) {
  const [from] = await provider.request({ method: "eth_requestAccounts" });
  await s.hooks.ensureChain(provider);
  s.held = await balanceOf(provider, s.data.home.token, from);
  return from;
}

// Checks the ETH balance, tries the transaction out, asks for a signature and waits for the receipt.
async function send(provider, from, tx) {
  const out = $("nineNote");
  const call = { from, to: tx.to, data: tx.data, value: toHex(tx.value) };
  const have = BigInt(await provider.request({ method: "eth_getBalance", params: [from, "latest"] }));
  if (have <= tx.value) throw new Error(`This wallet holds ${eth(have)} ETH on Robinhood Chain, which is not enough for this buy and its network fee.`);
  let gas;
  try {
    gas = BigInt(await provider.request({ method: "eth_estimateGas", params: [call] }));
  } catch (e) {
    if (e?.code === 4001) throw e;
    throw new Error("A test run of this buy failed, so nothing was sent. Prices may have moved. Try again.");
  }
  note(out, "Confirm the buy in your wallet.");
  const hash = await provider.request({ method: "eth_sendTransaction", params: [{ ...call, gas: toHex((gas * 13n) / 10n) }] });
  note(out, "Sent. Waiting for Robinhood Chain to confirm it.");
  const receipt = await landed(provider, hash);
  if (!receipt) throw new Error("Not confirmed yet. Look the transaction up in your wallet before you buy again.");
  if (BigInt(receipt.status) !== 1n) throw new Error("The buy did not go through and your ETH stayed in your wallet, apart from the network fee.");
  return { hash, receipt };
}

// Buys the $9BOX a wallet is short of. The transaction fails rather than deliver less than that.
async function topUp() {
  if (s.busy) return;
  const out = $("nineNote");
  const home = s.data.home;
  s.busy = true;
  drawPlan();
  try {
    const provider = await s.hooks.pickProvider();
    if (!provider) throw new Error("No wallet found in this browser.");
    const from = await connect(provider);
    const need = HOLD - s.held;
    if (need > 0n) {
      note(out, "Reading the price of $9BOX.");
      let wei = 10n ** 15n;
      let q = null;
      for (let i = 0; i < 4; i++) {
        const { ok, data } = await api(`/api/quote?legs=${home.token}:${wei}`);
        q = ok && data.legs?.[0]?.out ? { ...data.legs[0], out: BigInt(data.legs[0].out) } : null;
        if (!q) throw new Error("The price of $9BOX could not be read right now. Try again.");
        if (i && q.out >= (need * 102n) / 100n) break;
        wei = (((wei * need) / q.out) * 104n) / 100n + 1n;
        if (wei > MAX_WEI) throw new Error("That much $9BOX costs more than 5 ETH right now, which is the most one buy here can spend.");
      }
      if (q.out < need) throw new Error("The price of $9BOX is moving. Try again.");
      note(out, `Confirm in your wallet: ${whole(need)} $9BOX for about ${eth(wei)} ETH.`);
      await send(provider, from, buildBuy({ to: from, home: { token: home.token, hook: q.hook, wei, min: need }, coins: [], deadline: Math.floor(nowSec()) + 600 }));
      s.held = await balanceOf(provider, home.token, from);
    }
    note(out, s.held >= HOLD ? "Done. You can buy the nine now." : "", "ok");
  } catch (e) {
    note(out, s.hooks.walletError(e, "The buy did not go through."), "bad");
  } finally {
    s.busy = false;
    drawPlan();
  }
}

async function landed(provider, hash) {
  for (let i = 0; i < 90; i++) {
    const r = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null);
    if (r) return r;
    await sleep(1000);
  }
  return null;
}

function finish(list, got, hash) {
  const bought = list.filter((l) => got.get(l.token));
  const missed = list.filter((l) => !got.get(l.token));
  const back = missed.reduce((a, l) => a + l.wei, 0n);
  note($("nineNote"), "");
  const done = $("nineDone");
  done.hidden = false;
  fill(done,
    h("header.ch", {}, h("h2", { text: `You bought ${bought.length} coins` })),
    missed.length ? h("p.sub.long", { text: `${missed.map((l) => l.symbol).join(", ")} moved past your limit, so ${eth(back)} ETH came back to you.` }) : null,
    h("ul.legs9", {}, ...bought.map((l) => h("li", {}, logo(l, 28), h("span.cell", {}, h("b", { text: l.symbol })), h("span.cell.c-last", {}, h("b", { text: num(Number(formatEther(got.get(l.token)))) }))))),
    h("a.btn.g.full", { href: `${s.hooks.explorer()}/tx/${hash}`, target: "_blank", rel: "noopener", text: "See the transaction" }));
  play("nine");
  document.querySelectorAll(".box9").forEach((b) => got.get(b.dataset.token) && b.classList.add("lit"));
  setTimeout(() => document.querySelectorAll(".box9.lit").forEach((b) => b.classList.remove("lit")), 2600);
  done.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------- the screen ----------
export async function openNine(force) {
  if (!force && s.data && Date.now() - s.at < 120_000) return drawBoxes();
  if (!s.data) $("nineGrid").replaceChildren(...Array.from({ length: 9 }, () => h("article.box9.gl.sk")));
  const { ok, data } = await api("/api/nine");
  if (!ok) {
    $("nineWhen").textContent = data.error || "The picks could not be read right now. Trying again shortly.";
    setTimeout(() => s.hooks.view() === "nine" && !s.data && openNine(), 6000);
    return;
  }
  s.data = data;
  s.at = Date.now();
  drawBoxes();
  quote();
}

export function startNine(hooks) {
  s.hooks = hooks;
  $("nineAmts").replaceChildren(...AMOUNTS.map((v) => h("button", { type: "button", "data-v": v, text: v, onclick: () => (($("nineAmt").value = v), ask()) })));
  $("nineSlip").replaceChildren(...SLIPS.map((v) => h("button", { type: "button", text: `${v / 100}%`, "aria-pressed": String(v === s.slip), onclick: (e) => {
    s.slip = v;
    for (const b of $("nineSlip").children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    drawPlan();
  } })));
  $("nineAmt").addEventListener("input", ask);
  $("nineJump").addEventListener("click", () => $("nineBuy").scrollIntoView({ behavior: "smooth" }));
  $("nineForm").addEventListener("submit", buy);
  setInterval(() => s.hooks.view() === "nine" && !document.hidden && !s.busy && s.data?.home && quote(), 15_000);
}
