// The Trade screen, the Mixed Nine: one box of $9BOX and eight perps on Lighter, opened together
// from the visitor's own wallet, with their open positions and the way back out.
import { encodeFunctionData, formatEther, formatUnits, parseAbi, parseEther, parseUnits } from "viem";
import { HOLD, HOME_BPS, MAX_WEI, MIN_WEI, balanceOf, buildBuy, minOut, received } from "../shared/basket.js";
import { BUY, COIN } from "../shared/coin.js";
import { LIGHTER, TX, USDG, USDG_ID, leverage, order } from "../shared/lighter.js";
import { GROUPS, STOPS, TIMES, entry, exit, fundingDay, marginNeeded, maxTimes, pickEight, plan, readMarkets, room, stop } from "../shared/perps.js";
import { m as pons } from "./market.js";
import { readAccount, sendAll, takeOut, traderKey, watch } from "./perp.js";
import { play } from "./sound.js";
import { $, age, api, delta, fill, h, icon, logo, money, note, num } from "./util.js";
import { eth, sendTx } from "./wallet.js";

const ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)", "function deposit(address to, uint16 assetIndex, uint8 routeType, uint256 amount) payable"]);
const HOME = Object.freeze({ token: COIN, symbol: "9BOX", logo: `/api/logo?token=${COIN}` });
const AMOUNTS = { eth: ["0.05", "0.1", "0.25", "0.5"], usd: ["50", "100", "250", "500"] };
const s = {
  hooks: null, data: null, at: 0, boxes: [], times: 2, stop: 10,
  src: "eth", amounts: { eth: "0.1", usd: "100" }, quote: null, asked: 0, timer: 0,
  provider: null, wallet: null, held: null, usdg: 0n, acct: undefined, // undefined: not read yet, null: no account
  busy: false, sure: 0, steps: null, said: [""],
};
const nowSec = () => Date.now() / 1000;
const usd = (v) => `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const px = (v) => `$${v >= 1 ? v.toLocaleString("en-US", { maximumFractionDigits: v >= 10_000 ? 0 : 2 }) : num(v)}`;
const pc = (v) => `${Number(v.toFixed(1))}%`;
const whole = (v) => (v / 10n ** 18n).toLocaleString("en-US");
const say = (text, kind) => note($("trNote"), text, kind);
// The line under the open positions. It outlives the list, so closing the last one still gets its answer.
const tell = (text, kind) => ((s.said = [text, kind]), $("trPosNote") ? note($("trPosNote"), text, kind) : drawPositions());
const market = (symbol) => s.data.markets.find((x) => x.symbol === symbol);
const mark = (x) => ({ symbol: x.symbol, logo: `/api/logo?market=${encodeURIComponent(x.symbol)}` });
const boxes = () => s.boxes.map((b) => ({ ...b, market: market(b.symbol) }));
const kind = () => (s.src === "eth" ? "eth" : "usd");

// ---------- the amount ----------
function typed() {
  try {
    const v = $("trAmt").value.trim().replace(",", ".");
    const n = s.src === "eth" ? parseEther(v) : parseUnits(v, 6);
    return n > 0n ? n : null;
  } catch {
    return null;
  }
}
const splitEth = (wei) => ({ home: (wei * BigInt(HOME_BPS)) / 10_000n, usdg: wei - (wei * BigInt(HOME_BPS)) / 10_000n });
const out = (token) => {
  const leg = s.quote?.legs.find((l) => l.token === token.toLowerCase());
  return leg?.out ? BigInt(leg.out) : null;
};
// Dollars of margin the amount comes to.
function margin() {
  const v = typed();
  if (!v) return null;
  if (s.src !== "eth") return Number(formatUnits(v, 6));
  if (s.quote?.wei === v && out(USDG)) return Number(formatUnits(out(USDG), 6));
  return pons.data?.ethUsd ? Number(formatEther(splitEth(v).usdg)) * pons.data.ethUsd : null;
}

// ---------- the boxes ----------
function swapper(b, i) {
  const used = new Set(s.boxes.map((x) => x.symbol));
  const pick = h("select", { "aria-label": `Market in box ${i + 2}`, onchange: (e) => ((s.boxes[i] = { symbol: e.target.value, weight: b.weight, short: b.short }), e.target.blur(), draw()) },
    ...Object.entries(GROUPS).map(([g, label]) => h("optgroup", { label }, ...s.data.markets.filter((x) => x.group === g && (!used.has(x.symbol) || x.symbol === b.symbol)).map((x) => h("option", { value: x.symbol, selected: x.symbol === b.symbol, text: `${x.name} (${x.symbol})` })))));
  return h("label.b9-swap", {}, h("span", { text: "Swap" }), pick);
}
function box(b, i) {
  const x = b.market;
  const total = s.boxes.reduce((a, c) => a + c.weight, 0);
  const set = (over) => () => ((s.boxes[i] = { ...s.boxes[i], ...over }), draw());
  const side = (short, text) => h("button", { type: "button", "aria-pressed": String(b.short === short), "aria-label": `${text} ${x.symbol}`, "data-side": short ? "short" : "long", onclick: set({ short }), text });
  return h("article.box9.gl", { "data-off": b.weight ? null : "", "data-id": x.id, style: `--i:${i + 1}` },
    h("div.b9-top", {}, logo(mark(x), 44), h("span.cell", {}, h("b", { text: x.name }), h("small", { text: x.symbol })), swapper(b, i)),
    h("div.b9-mid", {}, h("span.cell", {}, h("b", { text: px(x.mark) }), delta(x.change)), h("div.side9", { role: "group", "aria-label": `Direction of ${x.symbol}` }, side(false, "Long"), side(true, "Short"))),
    h("div.b9-facts", {},
      h("div", {}, h("small", { text: "Volume" }), h("b", { text: `$${num(x.vol)}` })),
      h("div", {}, h("small", { text: "Funding, 8h" }), h("b", { text: x.funding == null ? "…" : `${(x.funding * 100).toFixed(4)}%` })),
      h("div", {}, h("small", { text: "Up to" }), h("b", { text: `${maxTimes(x)}x` }))),
    h("div.b9-share", {},
      h("button.b9-step", { type: "button", "aria-label": `Less ${x.symbol}`, disabled: b.weight === 0, onclick: set({ weight: b.weight - 1 }), text: "−" }),
      h("b", { text: b.weight ? pc(((s.src === "eth" ? 100 - HOME_BPS / 100 : 100) * b.weight) / total) : "Left out" }),
      h("button.b9-step", { type: "button", "aria-label": `More ${x.symbol}`, disabled: b.weight === 5, onclick: set({ weight: b.weight + 1 }), text: "+" })));
}
function homeBox() {
  const c = HOME;
  const live = pons.data?.coins.find((x) => x.token === c.token);
  const paid = s.src === "eth";
  return h("article.box9.gl.own9", { style: "--i:0", "data-off": paid ? null : "" },
    h("a.b9-top", { href: `#coin=${c.token}` }, logo(c, 44), h("span.cell", {}, h("b", { text: `$${c.symbol}` }), h("small", { text: "The coin itself" }))),
    live ? h("div.b9-mid", {}, h("span.cell", {}, h("b", { text: money(live.mcap, pons.data.ethUsd) }), delta(live.change))) : null,
    h("p.sub", { text: paid ? "No leverage. It goes straight to your wallet." : "Bought when you pay with ETH. Not part of this one." }),
    h("div.b9-lock", {}, icon("i-lock"), h("b", { text: `${HOME_BPS / 100}% of the ETH you pay` })));
}

// ---------- drawing ----------
function draw() {
  if (!s.data) return;
  const focus = document.activeElement?.getAttribute?.("aria-label");
  fill($("trGrid"), homeBox(), ...boxes().map(box));
  if (focus) document.querySelector(`#trGrid [aria-label="${CSS.escape(focus)}"]`)?.focus();
  $("trWhen").textContent = `${s.data.markets.length} markets on Lighter. Read ${age(nowSec() - s.data.at)} ago.`;
  $("trBuy").hidden = $("trJump").hidden = false;
  const all = s.boxes.every((b) => !b.short) ? "long" : s.boxes.every((b) => b.short) ? "short" : boxes().every((b) => b.short === b.market.change < 0) ? "day" : "";
  for (const b of $("trSides").children) b.setAttribute("aria-pressed", String(b.dataset.v === all));
  drawPlan();
}

const row = (k, v, sub) => [h("dt", { text: k }), h("dd", {}, h("span.cell", {}, h("b", { text: v }), sub ? h("small", { text: sub }) : null))];
function drawPlan() {
  const v = typed();
  const usdMargin = margin();
  const legs = usdMargin ? plan({ boxes: boxes(), usd: usdMargin, times: s.times }) : [];
  const size = legs.reduce((a, l) => a + l.usd, 0);
  const has = s.acct?.positions || [];
  const value = (s.acct?.value || 0) + (s.src === "lighter" ? 0 : usdMargin || 0);
  const known = has.map((p) => ({ usd: p.usd, keep: s.data.markets.find((x) => x.id === p.id)?.keep ?? 1200, short: p.short }));
  const far = room(value, [...legs.map((l) => ({ usd: l.usd, keep: l.market.keep, short: l.short })), ...known]);
  const fund = fundingDay(legs.map((l) => ({ usd: l.usd, short: l.short, funding: l.market.funding })));

  const rate = pons.data?.ethUsd;
  $("trUsd").textContent = s.src === "eth" ? (v && rate ? `About $${num(Number(formatEther(v)) * rate)}` : "") : "USDG";
  $("trPay").textContent = s.src === "eth" ? "You pay in ETH" : s.src === "usdg" ? "USDG from your wallet" : "Margin from your Lighter balance";
  for (const b of $("trAmts").children) b.setAttribute("aria-pressed", String(b.dataset.v === $("trAmt").value.trim()));
  drawSources();
  fill($("trFacts"),
    s.src === "eth" ? row(`$9BOX, ${HOME_BPS / 100}%`, v ? `${eth(splitEth(v).home)} ETH` : "…", s.quote?.wei === v && out(COIN) ? `${num(Number(formatEther(out(COIN))))} coins` : "to your wallet") : null,
    row("Your margin", usdMargin ? usd(usdMargin) : "…", "shared by all eight"),
    row("Positions in all", size ? usd(size) : "…", size ? `${legs.length} at about ${usd(size / legs.length)}` : ""),
    row("Liquidated if all prices move", far == null ? "…" : pc(far * 100), "against you at once"),
    row("Funding now", size ? `${fund > 0 ? "You pay" : "You get"} ${usd(Math.abs(fund))}` : "…", "a day, changes hourly"));

  const small = legs.filter((l) => l.small);
  const over = legs.filter((l) => l.over);
  const beyond = far != null && s.stop && s.stop / 100 >= far;
  const move = s.src === "eth" && s.quote?.wei === v ? s.quote.legs.filter((l) => l.move > 0.02).sort((a, b) => b.move - a.move)[0] : null;
  $("trWarn").textContent = beyond ? `At this leverage the account can be liquidated before a ${s.stop}% stop is reached. Use a tighter stop or less leverage.`
    : move ? `This amount moves the price of ${move.token === USDG.toLowerCase() ? "ETH against USDG" : "$9BOX"} by ${pc(move.move * 100)}. A smaller amount gets a better price.`
      : s.times >= 5 ? "At 5x, a move against you of less than a fifth can take all of the margin." : "";

  const short = s.held != null && s.held < HOLD;
  const most = s.src === "usdg" ? s.usdg : s.src === "lighter" ? BigInt(Math.floor((s.acct?.free || 0) * 1e6)) : null;
  const early = short ? `Hold ${whole(HOLD)} $9BOX to open` : !v ? "Enter an amount" : s.src === "eth" && v < MIN_WEI ? "At least 0.01 ETH" : s.src === "eth" && v > MAX_WEI ? "At most 5 ETH"
    : most != null && v > most ? `You have ${usd(Number(most) / 1e6)} there` : !legs.length ? "Fill at least one box" : over.length ? `${over[0].market.symbol} goes up to ${maxTimes(over[0].market)}x` : small.length ? "Too little for this many boxes" : beyond ? "Stop is past liquidation" : "";
  const btn = $("trGo");
  btn.textContent = s.busy ? "Working" : early || (s.src === "eth" ? `Open the nine for ${eth(v)} ETH` : `Open ${legs.length} positions`);
  btn.disabled = s.busy || !!early;
  if (small.length && !short && v) $("trWarn").textContent = `${small.map((l) => l.market.symbol).join(", ")} would be smaller than the $10 Lighter asks for. Pay in more or leave boxes out.`;
  drawHold();
}

function drawSources() {
  const list = [["eth", "ETH"], s.usdg >= 1_000_000n || s.src === "usdg" ? ["usdg", `USDG ${usd(Number(s.usdg) / 1e6)}`] : null, s.acct?.free >= 1 || s.src === "lighter" ? ["lighter", `Lighter ${usd(s.acct?.free || 0)}`] : null].filter(Boolean);
  const nav = $("trSrc");
  nav.hidden = list.length < 2;
  nav.replaceChildren(...list.map(([v, text]) => h("button", { type: "button", "aria-pressed": String(s.src === v), disabled: s.busy, onclick: () => source(v), text })));
}
function source(v) {
  s.amounts[kind()] = $("trAmt").value;
  s.src = v;
  const most = v === "usdg" ? Number(s.usdg) / 1e6 : v === "lighter" ? s.acct?.free || 0 : null;
  $("trAmt").value = most == null ? s.amounts.eth : String(Math.floor(Math.min(most, Number(s.amounts.usd) || most) * 100) / 100);
  drawAmounts();
  draw();
  ask();
}
function drawAmounts() {
  $("trAmts").replaceChildren(...AMOUNTS[kind()].map((v) => h("button", { type: "button", "data-v": v, text: s.src === "eth" ? v : `$${v}`, onclick: () => (($("trAmt").value = v), ask()) })));
}

function drawHold() {
  const has = s.held;
  const ok = has != null && has >= HOLD;
  const el = $("trHold");
  el.dataset.ok = ok ? "" : "no";
  fill(el, icon("i-lock"),
    h("p", { text: has == null ? `Opening here takes ${whole(HOLD)} $9BOX in your wallet.` : ok ? `Your wallet holds ${whole(has)} $9BOX, so you can open.` : `Your wallet holds ${whole(has)} of the ${whole(HOLD)} $9BOX it takes to open here. Closing and taking money out never need any.` }),
    has == null || ok ? null : h("i.hold-bar", { "aria-hidden": "true" }, h("i", { style: `width:${Number((has * 100n) / HOLD)}%` })),
    has == null || ok ? null : h("a.btn.g.full", { href: BUY, target: "_blank", rel: "noopener", text: "Get $9BOX on Pons" }));
}

function drawAccount() {
  const a = s.acct;
  const on = !!s.wallet;
  fill($("trAcct"),
    h("header.ch", {}, h("h2", { text: "Your Lighter account" }), h("p.sub", { text: a ? `Number ${a.id}` : "" })),
    !on ? h("p.sub.long", { text: "Connect your wallet to see your positions and balance. Reading costs nothing." }) : a === undefined ? h("p.sub", { text: "Reading your account" }) : !a ? h("p.sub.long", { text: "This wallet has no account at Lighter yet. The first time you open the nine makes one, owned by your wallet." }) : null,
    a ? h("dl", {}, row("Worth now", usd(a.value)), row("Free to use or take out", usd(a.free))) : null,
    !on ? h("button.btn.w.full", { type: "button", onclick: look, disabled: s.busy, text: "Connect wallet" }) : null,
    a && a.free >= 1 ? h("form.take9", { onsubmit: take, autocomplete: "off" }, h("label.pay9", {}, h("span", { text: "Take out, in USDG" }), h("input", { id: "trOut", inputmode: "decimal", maxlength: "12", value: String(Math.floor(a.free * 100) / 100) })), h("button.btn.g.full", { type: "submit", disabled: s.busy, text: "Send to my wallet" })) : null,
    a ? h("p.sub.long", { text: "Lighter pays out to the wallet that owns the account and to no other. It can take some hours, and it allows three payouts in two hours." }) : null);
  drawPositions();
}

function drawPositions() {
  const list = s.acct?.positions || [];
  $("trOpen").hidden = !list.length && !s.said[0];
  const all = list.reduce((a, p) => a + p.pnl, 0);
  const sure = s.sure > Date.now();
  fill($("trOpen"),
    h("header.ch", {}, h("h2", { text: "Open positions" }), h("p.sub", { text: list.length ? `${usd(all)} so far` : "None" })),
    h("ul.pos9", {}, ...list.map((p) => {
      const x = s.data?.markets.find((y) => y.id === p.id);
      return h("li", {}, x ? logo(mark(x), 36) : logo({ symbol: p.symbol }, 36),
        h("span.cell", {}, h("b", {}, `${x?.name || p.symbol} `, h("i.tag9", { "data-side": p.short ? "short" : "long", text: p.short ? "Short" : "Long" })), h("small", { text: `${usd(p.usd)} from ${px(p.entry)}` })),
        h("span.cell.c-last", {}, h("b", { "data-up": p.pnl >= 0 ? "" : null, text: usd(p.pnl) }), h("small", { text: p.stops ? "Stop set" : "No stop" })),
        h("button.btn.g.sm", { type: "button", disabled: s.busy || !x, "aria-label": `Close ${p.symbol}`, onclick: () => close([p]), text: "Close" }));
    })),
    list.length ? h(`button.btn.full.${sure ? "w" : "g"}`, { type: "button", disabled: s.busy, onclick: () => (sure ? close(list) : ((s.sure = Date.now() + 5000), drawPositions(), setTimeout(drawPositions, 5100))), text: s.busy ? "Working" : sure ? `Yes, close ${list.length === 1 ? "it" : `all ${list.length}`} now` : "Close everything" }) : null,
    h("p.note", { id: "trPosNote", role: "status" }));
  note($("trPosNote"), ...s.said);
}

// ---------- prices ----------
async function quote() {
  const wei = s.src === "eth" ? typed() : null;
  if (!wei) return null;
  const { home, usdg } = splitEth(wei);
  const id = ++s.asked;
  const { ok, data } = await api(`/api/quote?legs=${COIN}:${home},${USDG.toLowerCase()}:${usdg}`);
  if (id !== s.asked) return null;
  if (!ok) return null;
  s.quote = { wei, legs: data.legs, at: Date.now() };
  drawPlan();
  return s.quote;
}
function ask() {
  drawPlan();
  clearTimeout(s.timer);
  s.timer = setTimeout(quote, 300);
}

// ---------- the wallet ----------
async function connect() {
  const provider = await s.hooks.pickProvider();
  if (!provider) throw new Error("No wallet found in this browser. On a phone, open 9box.run in your wallet app's browser.");
  const [from] = await provider.request({ method: "eth_requestAccounts" });
  await s.hooks.ensureChain(provider);
  s.provider = provider;
  s.wallet = from;
  [s.held, s.usdg] = await Promise.all([balanceOf(provider, COIN, from), balanceOf(provider, USDG, from)]);
  await refresh();
  return { provider, from };
}
async function refresh() {
  if (!s.wallet) return;
  const a = await readAccount(s.wallet).catch(() => s.acct);
  s.acct = a;
  drawAccount();
  if (s.data) drawPlan();
}
async function look() {
  try {
    await connect();
    note($("trNote"), "");
  } catch (e) {
    note($("trNote"), s.hooks.walletError(e, "The wallet could not be connected."), "bad");
  }
}
// A wallet that already allowed this site is read without a question.
async function peek() {
  const provider = s.provider || s.hooks.quietProvider();
  if (s.wallet || !provider) return;
  const [from] = await provider.request({ method: "eth_accounts" }).catch(() => []);
  if (!from || s.wallet) return;
  s.wallet = from;
  s.provider = provider;
  const chain = await provider.request({ method: "eth_chainId" }).catch(() => 0);
  if (Number(chain) === 4663) [s.held, s.usdg] = await Promise.all([balanceOf(provider, COIN, from).catch(() => null), balanceOf(provider, USDG, from).catch(() => 0n)]);
  await refresh();
}

// ---------- the steps ----------
const STEPS = { swap: "Buy $9BOX and USDG", allow: "Let Lighter take the USDG", fund: "Move it into your Lighter account", key: "Approve a trading key", open: "Open the positions", stops: "Set the stops" };
function step(now) {
  if (now) s.steps.now = now;
  const at = s.steps.list.indexOf(s.steps.now);
  fill($("trSteps"), ...s.steps.list.map((k, i) => h("li", { "data-s": i < at || now === null ? "done" : i === at ? "now" : "wait", text: STEPS[k] })));
}
async function working(run, out, fallback) {
  if (s.busy) return;
  s.busy = true;
  drawAccount();
  drawPlan();
  try {
    await run();
  } catch (e) {
    const text = s.hooks.walletError(e, fallback);
    await refresh();
    out(text, "bad");
  } finally {
    s.busy = false;
    drawAccount();
    drawPlan();
  }
}

// Fresh prices from the exchange itself, or from our copy when it can't be reached directly.
async function fresh() {
  const d = await readMarkets().catch(async () => (await api("/api/perps")).data);
  if (!d?.markets || nowSec() - d.at > 60) throw new Error("Prices could not be read right now. Nothing was opened.");
  s.data = { ...s.data, ...d };
}

const open = () => working(async () => {
  $("trDone").hidden = true;
  s.said = [""];
  s.steps = null;
  fill($("trSteps"));
  say("Connecting to your wallet.");
  const { provider, from } = await connect();
  if (s.held < HOLD) return say("");
  const amount = typed();
  await fresh();
  const wants = margin();
  const first = plan({ boxes: boxes(), usd: wants, times: s.times });
  if (!wants) throw new Error("Prices could not be read right now. Try again.");
  if (first.some((l) => l.small || l.over)) return say("");
  const boxed = s.acct?.positions.find((p) => p.isolated && first.some((l) => l.market.id === p.id));
  if (boxed) throw new Error(`${boxed.symbol} already has a position with its own margin at Lighter. Swap that box or close the position first.`);

  let usdg = s.src === "lighter" ? null : amount;
  s.steps = { list: [...(s.src === "eth" ? ["swap"] : []), ...(s.src === "lighter" ? [] : ["allow", "fund"]), "key", "open", ...(s.stop ? ["stops"] : [])], now: null };
  if (s.src === "eth") {
    step("swap");
    say("Reading fresh prices.");
    const q = await quote();
    const [coins, dollars] = [out(COIN), out(USDG)];
    if (!q || !coins || !dollars) throw new Error("Prices could not be read right now. Try again.");
    const parts = splitEth(amount);
    const tx = buildBuy({
      to: from, deadline: Math.floor(nowSec()) + 600,
      home: { token: COIN, hook: q.legs[0].hook, wei: parts.home, min: minOut(coins, 500) },
      must: [{ token: USDG, wei: parts.usdg, min: minOut(dollars, 100) }],
    });
    const { receipt } = await sendTx(provider, from, tx, say);
    usdg = received(receipt.logs, from).get(USDG.toLowerCase()) || 0n;
    if (!usdg) throw new Error("The buy went through but no USDG was found in it. Look at your wallet.");
    s.usdg = await balanceOf(provider, USDG, from).catch(() => usdg);
  }
  if (usdg != null) {
    // From here on a stop leaves USDG in the wallet, so that becomes the way to pay.
    if (s.src === "eth") (s.src = "usdg"), ($("trAmt").value = formatUnits(usdg, 6)), drawAmounts(), draw();
    const before = s.acct?.cash || 0;
    step("allow");
    const mayTake = BigInt((await provider.request({ method: "eth_call", params: [{ to: USDG, data: `0xdd62ed3e${pad(from)}${pad(LIGHTER)}` }, "latest"] })) || 0);
    if (mayTake < usdg) await sendTx(provider, from, { to: USDG, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [LIGHTER, usdg] }) }, say, { what: "this approval", ask: `Allow exactly ${usd(Number(usdg) / 1e6)} in your wallet.` });
    step("fund");
    await sendTx(provider, from, { to: LIGHTER, data: encodeFunctionData({ abi: ERC20, functionName: "deposit", args: [from, USDG_ID, 0, usdg] }) }, say, { what: "this deposit", ask: "Confirm the deposit in your wallet." });
    say("On chain. Waiting for Lighter to count it, usually a minute or two.");
    const r = await watch(from, (a) => a.cash >= before + Number(usdg) / 1e6 * 0.98, { every: 3000, times: 120 });
    s.usdg = await balanceOf(provider, USDG, from).catch(() => 0n);
    s.acct = r.account;
    s.src = "lighter";
    $("trAmt").value = String(Math.floor(Number(usdg) / 1e4) / 100);
    drawAmounts();
    draw();
    if (!r.done) throw new Error("Lighter has not counted the deposit yet. It is safe in your account there. Come back in a few minutes and open from your Lighter balance.");
  }

  step("key");
  say("Checking this browser's trading key.");
  const key = await traderKey({ provider, address: from, account: s.acct.id, say });
  step("open");
  say("Reading fresh prices.");
  await fresh();
  s.acct = await readAccount(from);
  const legs = plan({ boxes: boxes(), usd: Math.min(margin(), s.acct.free), times: s.times });
  const small = legs.find((l) => l.small);
  if (small) throw new Error(`Your margin is now too little for ${small.market.symbol}. Leave a box out and open from your Lighter balance.`);
  const id = Date.now() * 64;
  const sets = legs.map((l) => [l.market.id, marginNeeded(l.market, s.times, s.acct.margins.get(l.market.id))]).filter(([, f]) => f);
  const was = new Map(s.acct.positions.map((p) => [p.id, p.short ? -p.size : p.size]));
  await sendAll(key, [...sets.map(([mk, fraction]) => [TX.leverage, leverage(key, { market: mk, fraction })]), ...legs.map((l, i) => [TX.order, order(key, entry(l, id + i))])]);
  say("Sent. Looking at what filled.");
  const moved = (a) => legs.filter((l) => {
    const p = a.positions.find((y) => y.id === l.market.id);
    return (p ? (p.short ? -p.size : p.size) : 0) !== (was.get(l.market.id) || 0);
  });
  const seen = await watch(from, (a) => moved(a).length === legs.length, { every: 1500, times: 10 });
  if (!seen.account) throw new Error("The orders were sent but your account could not be read. Look at your positions before you open again.");
  s.acct = seen.account;
  const filled = moved(s.acct);
  if (!filled.length) throw new Error("None of the positions opened: prices ran past the 1% limit. Your margin is still in your Lighter account.");

  let bare = [];
  if (s.stop) {
    step("stops");
    const need = s.acct.positions.filter((p) => !p.stops && filled.some((l) => l.market.id === p.id)).map((p) => ({ ...p, market: s.data.markets.find((x) => x.id === p.id) }));
    if (need.length) {
      say("Setting the stops.");
      await sendAll(key, need.map((p, i) => [TX.order, order(key, stop(p, s.stop, id + 32 + i))]));
      const r = await watch(from, (a) => need.every((p) => a.positions.find((y) => y.id === p.id)?.stops), { every: 1500, times: 8 });
      s.acct = r.account || s.acct;
      bare = need.filter((p) => !s.acct.positions.find((y) => y.id === p.id)?.stops);
    }
  }
  step(null);
  finish(legs, filled, bare);
  source("eth");
}, say, "The nine could not be opened.");

const pad = (a) => a.slice(2).toLowerCase().padStart(64, "0");

function finish(legs, filled, bare) {
  const missed = legs.filter((l) => !filled.includes(l));
  say("");
  const done = $("trDone");
  done.hidden = false;
  fill(done,
    h("header.ch", {}, h("h2", { text: `${filled.length} of ${legs.length} positions are open` })),
    missed.length ? h("p.sub.long", { text: `${missed.map((l) => l.market.symbol).join(", ")} moved past the 1% limit and did not open. That margin is free in your account.` }) : null,
    bare.length ? h("p.warn9", { text: `No stop is set on ${bare.map((p) => p.symbol).join(", ")}. Close it here or set one at Lighter.` }) : null,
    h("p.sub.long", { text: "They stay open until you close them, a stop closes them, or Lighter liquidates them. Your positions are listed on this page." }),
    h("a.btn.g.full", { href: "#trade", onclick: (e) => (e.preventDefault(), $("trOpen").scrollIntoView({ behavior: "smooth" })), text: "See my positions" }));
  play("nine");
  const ids = new Set(filled.map((l) => String(l.market.id)));
  document.querySelectorAll("#trGrid .box9").forEach((b) => ids.has(b.dataset.id) && b.classList.add("lit"));
  setTimeout(() => document.querySelectorAll("#trGrid .box9.lit").forEach((b) => b.classList.remove("lit")), 2600);
  done.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------- the way out ----------
const close = (list) => working(async () => {
  s.sure = 0;
  tell("Connecting to your wallet.");
  const ids = new Set(list.map((p) => p.id));
  const { provider, from } = await connect();
  tell("Reading fresh prices.");
  const key = await traderKey({ provider, address: from, account: s.acct.id, say: tell });
  await fresh();
  const now = s.acct.positions.filter((p) => ids.has(p.id)).map((p) => ({ ...p, market: s.data.markets.find((x) => x.id === p.id) })).filter((p) => p.market);
  if (!now.length) return tell("Already closed.", "ok");
  const id = Date.now() * 64;
  tell("Closing.");
  await sendAll(key, now.map((p, i) => [TX.order, order(key, exit(p, id + i))]));
  const r = await watch(from, (a) => !a.positions.some((p) => ids.has(p.id)), { every: 1500, times: 10 });
  s.acct = r.account || s.acct;
  drawAccount();
  const left = s.acct.positions.filter((p) => ids.has(p.id));
  if (left.length) throw new Error(`Still open: ${left.map((p) => p.symbol).join(", ")}. The price moved more than 3% or there was too little on the other side. Try again.`);
  play("ok");
  tell(`Closed ${now.map((p) => p.symbol).join(", ")}.`, "ok");
}, tell, "The positions could not be closed.");

function take(ev) {
  ev.preventDefault();
  const text = $("trOut").value.trim().replace(",", ".");
  return working(async () => {
    let amount = 0n;
    try {
      amount = parseUnits(text, 6);
    } catch {}
    if (amount < 1_000_000n) throw new Error("Take out at least 1 USDG.");
    if (Number(amount) / 1e6 > s.acct.free) throw new Error(`Only ${usd(s.acct.free)} is free. Close positions to free more.`);
    const { provider, from } = await connect();
    const key = await traderKey({ provider, address: from, account: s.acct.id, say });
    say("Asking Lighter for the payout.");
    await takeOut(key, Number(amount));
    await watch(from, (a) => a.free < s.acct.free - Number(amount) / 2e6, { every: 1500, times: 6 });
    await refresh();
    note($("trNote"), `${usd(Number(amount) / 1e6)} is on its way from Lighter to your wallet as USDG. This can take some hours.`, "ok");
  }, say, "The payout could not be asked for.");
}

// ---------- the screen ----------
async function loadPrices() {
  let { ok, data } = await api("/api/perps");
  if (!ok) [ok, data] = await readMarkets().then((d) => [true, { ...d, picks: pickEight(d.markets) }], () => [false, data]);
  if (!ok) {
    $("trWhen").textContent = data.error || "Lighter could not be read right now. Trying again shortly.";
    return false;
  }
  s.data = data;
  s.at = Date.now();
  if (!s.boxes.length) s.boxes = data.picks.map((symbol) => ({ symbol, weight: 1, short: false }));
  s.boxes = s.boxes.filter((b) => market(b.symbol));
  return true;
}
export async function openTrade() {
  if (!s.data) $("trGrid").replaceChildren(...Array.from({ length: 9 }, () => h("article.box9.gl.sk")));
  drawAccount();
  const ok = (s.data && Date.now() - s.at < 15_000) || (await loadPrices());
  if (!ok) return setTimeout(() => s.hooks.view() === "trade" && !s.data && openTrade(), 6000);
  draw();
  quote();
  peek();
}

export function startTrade(hooks) {
  s.hooks = hooks;
  drawAmounts();
  const seg = (id, list, text, now, set) => $(id).replaceChildren(...list.map((v) => h("button", { type: "button", "data-v": v, text: text(v), "aria-pressed": String(v === now), onclick: (e) => {
    set(v);
    for (const b of $(id).children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    drawPlan();
  } })));
  seg("trTimes", TIMES, (v) => `${v}x`, s.times, (v) => (s.times = v));
  seg("trStop", STOPS, (v) => (v ? `${v}%` : "None"), s.stop, (v) => (s.stop = v));
  $("trSides").replaceChildren(...[["long", "All long"], ["short", "All short"], ["day", "With the day"]].map(([v, text]) => h("button", { type: "button", "data-v": v, text, onclick: () => {
    s.boxes = boxes().map(({ market: x, ...b }) => ({ ...b, short: v === "short" || (v === "day" && x.change < 0) }));
    draw();
  } })));
  $("trAmt").addEventListener("input", ask);
  $("trJump").addEventListener("click", () => $("trBuy").scrollIntoView({ behavior: "smooth" }));
  $("trForm").addEventListener("submit", (e) => (e.preventDefault(), open()));
  setInterval(async () => {
    if (s.hooks.view() !== "trade" || document.hidden || s.busy) return;
    // A menu that is open or an amount being typed is not drawn over.
    const at = document.activeElement;
    if (await loadPrices()) at?.closest?.("#trGrid select") ? drawPlan() : draw();
    if (!s.busy && at?.id !== "trOut") quote(), refresh();
  }, 15_000);
}
