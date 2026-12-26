import { parseEther, toHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { chart } from "./charts.js";
import { arrive, flip } from "./fx.js";
import { capChart, m, onMarket, openCoin, startMarket, tile } from "./market.js";
import { askedBefore, startBoxy } from "./boxy.js";
import { openDuel, startDuel } from "./duel.js";
import { openNine, startNine } from "./nine.js";
import { openTrade, startTrade } from "./trade.js";
import "./snow.js";
import { $, api, count, dayClock, delta, fill, h, jump, logo, money, note, num, short, sleep, usdMicro as usd } from "./util.js";

const el = Object.fromEntries(
  ["walletBtn", "walletBtn2", "balPill", "balTop", "chatPanel", "whoMark", "whoName", "whoSub", "liveWrap", "liveOn", "newChat", "emptyTitle", "emptyText", "emptyDim", "emptyChips",
    "msgs", "empty", "composer", "input", "send", "chatNote", "mineCard", "mineList", "allCard", "agentList", "earnRows", "launchForm", "agName", "agSymbol", "agLogo", "agInstr",
    "launchBtn", "launchNote", "pvLogo", "pvName", "pvSym", "priceNote", "signedOut", "signedIn", "walletSheet", "walletList", "acctNote", "acctSub", "acctKpis", "spendChart",
    "signOut", "credits", "amt", "est", "depForm", "depBtn", "claimForm", "txh", "depNote", "hist", "prices"].map((id) => [id, $(id)]),
);

const state = {
  cfg: null, me: null, provider: null, busy: false, abort: null,
  view: "terminal",
  target: { kind: "claude" }, // who the chat panel talks to: claude, coin (with .coin) or agent (with .agent)
  chats: new Map(), // conversation per target
  live: true,
  agents: [], logo: null, polls: new Map(), after: null,
};
const PENDING_KEY = "nb_pending_deposit";
const keyOf = (t) => (t.kind === "coin" ? `coin:${t.coin.token}` : t.kind === "agent" ? t.agent.id : "");
const talk = () => {
  const key = keyOf(state.target);
  if (!state.chats.has(key)) state.chats.set(key, []);
  return state.chats.get(key);
};
function walletError(e, fallback) {
  if (e?.code === 4001) return "You declined in your wallet.";
  if (e?.code === -32002) return "Your wallet already has a request open. Check the wallet window.";
  return e?.shortMessage || e?.message || fallback;
}

// ---------- config and prices ----------
async function loadConfig() {
  const { ok, data } = await api("/api/config");
  if (!ok) throw new Error("config");
  state.cfg = data;
  const p = data.model;
  el.prices.replaceChildren(...[["Input", p.short.inPer1M], ["Output", p.short.outPer1M], ["Cached input", p.short.cacheReadPer1M]].map(([k, v]) => h("tr", {}, h("td", { text: k }), h("td", { text: `$${v.toFixed(2)}` }))));
  el.priceNote.textContent = `Prompts over ${(p.longPromptTokens / 1000).toFixed(0)}K tokens cost ${(p.long.inPer1M / p.short.inPer1M).toFixed(0)} times as much. Each reply is charged from the token count Anthropic reports for it. Live Pons data adds about 2,000 input tokens to a question.`;
  updateEstimate();
}
// What a typical reply costs in dollars: 1,000 tokens in, 300 out.
const replyUsd = () => (state.cfg ? (1000 * state.cfg.model.short.inPer1M + 300 * state.cfg.model.short.outPer1M) / 1e6 : 0);

// ---------- wallet ----------
const announced = [];
window.addEventListener("eip6963:announceProvider", (e) => {
  if (!announced.some((p) => p.info.uuid === e.detail.info.uuid)) announced.push(e.detail);
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

function pickProvider() {
  return new Promise((resolve) => {
    if (state.provider) return resolve(state.provider);
    const list = announced.length ? announced : window.ethereum ? [{ info: { name: "Browser wallet", uuid: "injected" }, provider: window.ethereum }] : [];
    if (!list.length) return resolve(null);
    if (list.length === 1) return resolve((state.provider = list[0].provider));
    el.walletList.replaceChildren(
      ...list.map((w) => {
        const b = document.createElement("button");
        b.type = "button";
        if (typeof w.info.icon === "string" && w.info.icon.startsWith("data:image/")) {
          const img = document.createElement("img");
          img.src = w.info.icon;
          img.alt = "";
          b.append(img);
        }
        b.append(document.createTextNode(w.info.name));
        b.onclick = () => {
          el.walletList.hidden = true;
          resolve((state.provider = w.provider));
        };
        return b;
      }),
    );
    el.walletList.hidden = false;
    note(el.acctNote, "Choose the wallet to use.");
    openSheet();
  });
}

async function ensureChain(provider) {
  const c = state.cfg.chain;
  const current = await provider.request({ method: "eth_chainId" });
  if (String(current).toLowerCase() === c.hex) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: c.hex }] });
  } catch (e) {
    if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: c.hex, chainName: c.name, nativeCurrency: c.nativeCurrency, rpcUrls: [c.rpc], blockExplorerUrls: [c.explorer] }],
    });
  }
}

const openSheet = () => el.walletSheet.open || el.walletSheet.showModal();

async function signIn() {
  note(el.acctNote, "");
  const provider = await pickProvider();
  if (!provider) {
    openSheet();
    note(el.acctNote, "No wallet found in this browser. Install a wallet such as MetaMask or Rabby and reload, or on a phone open 9box.run in your wallet app's browser.", "bad");
    return;
  }
  el.walletBtn.disabled = el.walletBtn2.disabled = true;
  try {
    const [address] = await provider.request({ method: "eth_requestAccounts" });
    const { ok, data } = await api("/api/auth/nonce");
    if (!ok) throw new Error(data.error || "Could not start sign-in.");
    const message = createSiweMessage({
      domain: location.host,
      address,
      statement: "Sign in to 9box.run. This costs nothing and sends nothing on chain.",
      uri: location.origin,
      version: "1",
      chainId: state.cfg.chain.id,
      nonce: data.nonce,
      issuedAt: new Date(),
      expirationTime: new Date(Date.now() + 10 * 60_000),
    });
    note(el.acctNote, "Sign the message in your wallet.");
    const signature = await provider.request({ method: "personal_sign", params: [toHex(message), address] });
    const res = await api("/api/auth/verify", { message, signature });
    if (!res.ok) throw new Error(res.data.error || "Sign-in failed.");
    note(el.acctNote, "");
    if (el.walletSheet.open) el.walletSheet.close();
    await refreshMe();
  } catch (e) {
    openSheet();
    note(el.acctNote, walletError(e, "Sign-in failed."), "bad");
  } finally {
    el.walletBtn.disabled = el.walletBtn2.disabled = false;
  }
}

async function signOut() {
  await api("/api/auth/logout", {});
  state.me = null;
  render();
}

// ---------- account ----------
async function refreshMe() {
  const { ok, data } = await api("/api/me");
  const was = !!state.me;
  state.me = ok ? data : null;
  render();
  if (was !== !!state.me) loadAgents();
  return state.me;
}

// The last 14 days, days without replies included as zero.
function days(usage) {
  const by = new Map((usage || []).map((u) => [u.day, u]));
  return Array.from({ length: 14 }, (_, i) => {
    const day = new Date(Date.now() - (13 - i) * 86_400_000).toISOString().slice(0, 10);
    return by.get(day) || { day, replies: 0, micro: 0 };
  });
}
const dayName = (d) => (d.day ? new Date(`${d.day}T12:00:00Z`).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" }) : "");

function render() {
  const me = state.me;
  document.body.classList.toggle("authed", !!me);
  el.signedOut.hidden = !!me;
  el.signedIn.hidden = !me;
  el.credits.hidden = !me;
  el.balPill.hidden = !me;
  el.walletBtn.hidden = !!me;
  const ready = !!state.cfg?.ready?.chat;
  el.input.disabled = !ready;
  const who = state.target.kind === "agent" ? state.target.agent.name : "Claude";
  el.input.placeholder = !ready ? "Chat is unavailable right now" : state.target.kind === "coin" ? `Ask about ${state.target.coin.symbol}` : `Message ${who}`;
  syncSend();
  el.launchBtn.disabled = !me || !state.canLaunch;
  el.acctSub.hidden = !!me;
  if (!me) return;
  el.balTop.textContent = usd(me.balance, 2);
  const use = days(me.usage);
  const sum = (k) => use.reduce((a, d) => a + d[k], 0);
  el.acctKpis.replaceChildren(
    tile("Credits", usd(me.balance, 2), !me.balance && me.free ? freeText(me.free, "left") : `about ${count(Math.floor(me.balance / 1e6 / (replyUsd() || 1)))} short replies`),
    tile("Replies, 14 days", count(sum("replies")), usd(sum("micro"))),
    tile("Wallet", short(me.address), "Robinhood Chain"),
  );
  if (state.view === "account") {
    chart(el.spendChart, {
      kind: "columns", height: 160, empty: "No replies paid for in the last 14 days.", label: "Spending on replies per day", data: use.map((d) => ({ ...d, y: d.micro / 1e6 })),
      x: dayName, y: (v) => (v < 0.01 ? `$${Number(v.toPrecision(2))}` : `$${num(v)}`), rows: (d) => [[usd(d.micro || 0), "spent"], [count(d.replies || 0), "replies"]], names: ["Day"],
    });
  }
  const list = me.deposits || [];
  el.hist.replaceChildren(...(list.length ? list.map((d) => h("li", {}, h("a", { href: `${state.cfg.chain.explorer}/tx/${d.hash}`, target: "_blank", rel: "noopener", text: short(d.hash) }), h("span", { text: dayClock(d.at / 1000) }), h("b", { text: `+${usd(d.credit, 2)}` }))) : [h("li.sub", { text: "Nothing added yet." })]));
}

// ---------- credits ----------
function updateEstimate() {
  const v = Number(el.amt.value);
  const p = state.cfg?.ethUsd;
  el.est.textContent = Number.isFinite(v) && v > 0 && p ? `About $${(v * p).toFixed(2)} in credits at $${p.toFixed(0)} per ETH` : "";
}

async function deposit(ev) {
  ev.preventDefault();
  note(el.depNote, "");
  const amount = el.amt.value.trim();
  let wei;
  try {
    wei = parseEther(amount);
  } catch {
    return note(el.depNote, "Enter an amount of ETH, like 0.002.", "bad");
  }
  if (wei <= 0n) return note(el.depNote, "Enter an amount above zero.", "bad");
  if (wei > parseEther("1")) return note(el.depNote, "Send at most 1 ETH at a time.", "bad");
  const provider = await pickProvider();
  if (!provider) return note(el.depNote, "No wallet found in this browser.", "bad");
  el.depBtn.disabled = true;
  try {
    const [from] = await provider.request({ method: "eth_requestAccounts" });
    if (from.toLowerCase() !== state.me.address.toLowerCase()) {
      throw new Error(`Switch your wallet to ${short(state.me.address)}, the wallet you signed in with.`);
    }
    note(el.depNote, "Switching your wallet to Robinhood Chain.");
    await ensureChain(provider);
    note(el.depNote, "Confirm the transfer in your wallet.");
    const hash = await provider.request({
      method: "eth_sendTransaction",
      params: [{ from, to: state.cfg.treasury, value: toHex(wei) }],
    });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ hash, address: state.me.address }));
    await claim(hash);
  } catch (e) {
    note(el.depNote, walletError(e, "The transfer did not go through."), "bad");
  } finally {
    el.depBtn.disabled = false;
  }
}

async function claim(hash) {
  note(el.depNote, "Waiting for Robinhood Chain to confirm the transfer.");
  for (let i = 0; i < 80; i++) {
    const { status, data } = await api("/api/credits/claim", { txHash: hash });
    if (status === 200) {
      localStorage.removeItem(PENDING_KEY);
      note(el.depNote, `Added ${usd(data.credited, 2)} in credits.`, "ok");
      await refreshMe();
      return;
    }
    if (status === 202) {
      await sleep(3000);
      continue;
    }
    if (status === 409) {
      localStorage.removeItem(PENDING_KEY);
      note(el.depNote, data.error, "ok");
      await refreshMe();
      return;
    }
    if (status >= 500 && i < 79) {
      await sleep(4000);
      continue;
    }
    localStorage.removeItem(PENDING_KEY);
    note(el.depNote, data.error || "This transfer could not be added.", "bad");
    return;
  }
  note(el.depNote, "Still not confirmed. Paste the transaction hash under Sent ETH already? to check again.", "bad");
}

// ---------- chat ----------
function bubble(role, text = "") {
  el.empty.hidden = true;
  const d = h(`div.msg.${role}`, { text });
  el.msgs.append(d);
  el.msgs.scrollTop = el.msgs.scrollHeight;
  return d;
}

function syncSend() {
  el.send.disabled = !state.cfg?.ready?.chat || (!state.busy && !el.input.value.trim());
  el.send.setAttribute("aria-label", state.busy ? "Stop" : "Send");
  el.send.firstElementChild.firstElementChild.setAttribute("href", state.busy ? "#stop" : "#up");
}

// Reads the server's events: thinking, text, then done or error.
async function readEvents(res, on) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = done ? "" : parts.pop();
    for (const part of parts) {
      const line = part.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      try {
        on(JSON.parse(line.slice(5)));
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
    }
    if (done) return;
  }
}

async function send(ev) {
  ev.preventDefault();
  if (state.busy) {
    state.abort?.abort();
    return;
  }
  const text = el.input.value.trim();
  if (!text) return;
  if (!state.me) {
    note(el.chatNote, "Sign in with your wallet to send this. Your message stays here.");
    return signIn();
  }
  note(el.chatNote, "");
  el.input.value = "";
  autoGrow();
  const messages = talk();
  const target = state.target;
  const agent = target.kind === "agent" ? target.agent : null;
  const extra = agent ? { agent: agent.id } : target.kind === "coin" ? { coin: target.coin.token } : state.live ? { market: true } : {};
  messages.push({ role: "user", content: text });
  const asked = bubble("user", text);
  const reply = bubble("assistant");
  reply.classList.add("thinking");
  reply.textContent = extra.market || extra.coin ? "Reading live data" : "Thinking";
  state.busy = true;
  state.abort = new AbortController();
  syncSend();
  let got = "";
  let end = null;
  let broke = false;
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ messages: messages.slice(-39), ...extra }),
      signal: state.abort.signal,
    });
    if (!res.ok) {
      let msg = `The request failed (${res.status}).`;
      try {
        msg = (await res.json()).error || msg;
      } catch {}
      if (res.status === 402) {
        msg = "Not enough credits for this message. Add credits to keep chatting.";
        broke = true;
      }
      if (res.status === 401) {
        msg = "Your session ended. Sign in again.";
        state.me = null;
        render();
      }
      throw new Error(msg);
    }
    await readEvents(res, (e) => {
      if (e.type === "thinking" && !got) reply.textContent = "Thinking";
      else if (e.type === "text") {
        if (!got) reply.classList.remove("thinking");
        got += e.text;
        reply.textContent = got;
        el.msgs.scrollTop = el.msgs.scrollHeight;
      } else if (e.type === "done" || e.type === "error") end = e;
    });
    if (end?.type === "error" && !got) throw new Error(end.error);
    if (!got && end?.stop === "refusal") throw new Error("Claude declined to answer this.");
    if (!got) throw new Error("Claude returned an empty reply.");
    messages.push({ role: "assistant", content: got });
  } catch (e) {
    const stopped = e?.name === "AbortError" || state.abort?.signal.aborted;
    if (got) {
      messages.push({ role: "assistant", content: got });
      reply.classList.remove("thinking");
    } else {
      // Nothing came back: take the message back into the box so it can be sent again.
      reply.remove();
      asked.remove();
      messages.pop();
      if (!el.input.value) {
        el.input.value = text;
        autoGrow();
      }
      if (!stopped) bubble("error", e?.message || "The request failed.").append(broke ? h("a.btn.w.sm", { href: "#account", text: "Add credits" }) : "");
    }
  } finally {
    state.busy = false;
    state.abort = null;
    syncSend();
    if (got) {
      const meta = document.createElement("span");
      meta.className = "meta";
      const parts = [agent ? agent.name : "Claude Haiku 5.5"];
      if (end?.cost != null) parts.push(`${usd(end.cost)}${end.payer === "agent" ? " from coin fees" : end.payer === "free" ? ", free for you" : ""}`);
      if (end?.stop === "max_tokens") parts.push("cut off at the length limit");
      if (end?.type === "error") parts.push("the reply broke off");
      if (end?.stop === "refusal") parts.push("Claude declined to go on");
      meta.textContent = parts.join(" · ");
      reply.append(meta);
    }
    if (state.me) await refreshMe();
    if (agent && state.view === "agent" && state.target.agent?.id === agent.id) openAgent(agent.id);
  }
}

// Puts the chat panel in `slot`, talking to `target`.
const HOMES = { chat: "v-chat", coin: "coinRail", agent: "agentRail" };
function showChat(target) {
  if (state.busy && keyOf(target) !== keyOf(state.target)) state.abort?.abort();
  const changed = keyOf(target) !== keyOf(state.target) || !el.chatPanel.dataset.drawn;
  state.target = target;
  const home = $(HOMES[state.view]);
  if (home && el.chatPanel.parentElement !== home) home.prepend(el.chatPanel);
  drawWho();
  if (!changed) return render();
  el.chatPanel.dataset.drawn = "1";
  note(el.chatNote, state.cfg.ready.chat ? "" : "Chat is unavailable on this deployment right now.", "bad");
  el.msgs.replaceChildren(el.empty);
  const list = talk();
  el.empty.hidden = list.length > 0;
  for (const x of list) bubble(x.role, x.content);
  render();
}

const freeText = (n, tail) => `${n} free ${n === 1 ? "reply" : "replies"} ${tail}`;

const ASKS = {
  claude: ["Sum up the last 24 hours on Pons", "Which new coins have real trading?", "How do creator fees work?"],
  coin: ["Explain this chart", "How much of the trading is buying?", "What are the risks here?"],
  agent: ["What can you help with?", "How is your coin doing?"],
};
function drawWho() {
  const { kind, agent, coin } = state.target;
  el.whoMark.replaceChildren(kind === "agent" ? logo(agent, 36) : kind === "coin" ? logo(coin, 36) : $("lgMark").content.cloneNode(true));
  el.whoName.textContent = kind === "agent" ? agent.name : kind === "coin" ? `Ask about ${coin.symbol}` : "Claude Haiku 5.5";
  el.whoSub.textContent = kind === "agent" ? `$${agent.symbol} · ${usd(agent.balance, 2)} in fees` : kind === "coin" ? "Claude Haiku 5.5, with live data" : "by Anthropic";
  el.liveWrap.hidden = kind !== "claude";
  el.emptyTitle.textContent = kind === "agent" ? `Talk to ${agent.name}` : kind === "coin" ? `What is ${coin.symbol} doing?` : "Ask Claude";
  el.emptyText.textContent = kind === "agent"
    ? "Replies are paid from this agent's coin fees while they last, then from your credits."
    : kind === "coin" ? "Claude reads this coin's price, trades and creator fees from the chain with every question." : "Claude answers with live numbers from Pons, or about anything else. You pay per reply, usually a fraction of a cent.";
  const free = state.me ? !state.me.balance && state.me.free : state.cfg?.freeReplies;
  if (free) el.emptyText.textContent += state.me ? ` You have ${freeText(free, "left")}.` : ` A new wallet gets ${freeText(free, "to try it")}.`;
  el.emptyDim.textContent = "Messages go to Anthropic's API and are not stored by 9box.run, so a chat lasts as long as this tab.";
  el.emptyChips.replaceChildren(...ASKS[kind].map((q) => h("button.chip", { type: "button", text: q, onclick: () => ask(q) })));
}

// Sends `text` in the chat that is open now.
function ask(text) {
  el.input.value = text;
  autoGrow();
  syncSend();
  if (!state.busy) el.composer.requestSubmit();
}

function autoGrow() {
  el.input.style.height = "auto";
  el.input.style.height = `${Math.min(el.input.scrollHeight, 180)}px`;
}

// ---------- screens ----------
// #terminal, #coin=<address>, #nine, #duel, #duel=<id>, #answer=<id>, #trade, #chat, #loop, #agent=<id>, #account
const TAB = { terminal: "terminal", coin: "terminal", nine: "nine", duel: "duel", trade: "trade", chat: "chat", loop: "loop", agent: "loop", account: "account" };
const VIEWS = Object.keys(TAB);
let routed = false;
async function route() {
  const hash = location.hash.slice(1).toLowerCase();
  const agentId = /^agent=([0-9a-f]{16})$/.exec(hash)?.[1];
  const token = /^coin=(0x[0-9a-f]{40})$/.exec(hash)?.[1];
  const duel = /^(duel|answer)=([0-9a-f]{12})$/.exec(hash);
  const view = agentId ? "agent" : token ? "coin" : duel ? "duel" : VIEWS.includes(hash) && hash !== "coin" && hash !== "agent" ? hash : "terminal";
  const moved = view !== state.view || !!agentId || !!token || !!duel;
  state.view = view;
  boxy.show(!["chat", "coin", "agent"].includes(view));
  const show = () => {
    for (const v of VIEWS) $(`v-${v}`).hidden = v !== view;
    for (const a of document.querySelectorAll("[data-tab]")) a.toggleAttribute("aria-current", a.dataset.tab === TAB[view]);
    if (moved) scrollTo(0, 0);
  };
  if (moved && routed) await flip(show, VIEWS.indexOf(view));
  else show();
  routed = true;
  if (view !== "coin") m.coin = null;
  if (view === "chat") {
    showChat({ kind: "claude" });
    const q = state.after;
    state.after = null;
    if (q) ask(q);
  } else if (view === "coin") {
    el.chatPanel.hidden = true;
    const c = await openCoin(token);
    if (c && state.view === "coin") {
      el.chatPanel.hidden = false;
      showChat({ kind: "coin", coin: c });
    }
  } else if (view === "agent") openAgent(agentId, true);
  else if (view === "nine") openNine();
  else if (view === "duel") openDuel(duel && { id: duel[2], answer: duel[1] === "answer" });
  else if (view === "trade") openTrade();
  else if (view === "loop") loadAgents();
  else if (view === "account") render();
  if (view === "chat" || view === "agent") el.chatPanel.hidden = false;
}

// ---------- agents ----------
const STATUS = { sending: "Sending to Pons", queued: "Queued at Pons", submitted: "Launch transaction sent", confirmed: "Live", failed: "Did not launch", expired: "Did not launch" };
const PENDING = ["sending", "queued", "submitted"];

function agentCard(a) {
  const live = a.status === "confirmed";
  const seen = live && m.data?.coins.concat(m.data.fresh).find((c) => c.token === a.token);
  return h("a.agent", { href: `#agent=${a.id}`, "data-id": a.id },
    logo(a, 52),
    h("span.agent-body", {}, h("b", {}, a.name, h("span.sym", { text: ` $${a.symbol}` })),
      h("small", { "data-state": live ? "" : PENDING.includes(a.status) ? "wait" : "bad", text: live ? `${usd(a.balance, 2)} in fees to spend` : STATUS[a.status] || a.status })),
    seen ? h("span.cell", {}, h("b", { text: money(seen.mcap, m.data.ethUsd) }), delta(seen.change)) : null);
}

async function loadAgents() {
  const { ok, data } = await api("/api/agents");
  if (!ok) return note(el.launchNote, data.error || "Agents could not be loaded. Reload to try again.", "bad");
  state.agents = data.agents;
  state.canLaunch = data.canLaunch;
  el.agentList.replaceChildren(...data.agents.map(agentCard));
  el.allCard.hidden = !data.agents.length;
  el.mineCard.hidden = !data.mine.length;
  el.mineList.replaceChildren(...data.mine.map(agentCard));
  for (const a of data.mine) if (PENDING.includes(a.status)) watchLaunch(a.id);
  el.launchBtn.disabled = !(data.canLaunch && state.me);
  if (!data.canLaunch) note(el.launchNote, "Launching agents is unavailable on this deployment right now.", "bad");
  else if (!state.me) note(el.launchNote, "Sign in to launch an agent.");
  else if (el.launchNote.textContent === "Sign in to launch an agent.") note(el.launchNote, "");
}

// Creator fees of real coins, and how many replies they would cover.
function drawEarners(d) {
  const each = replyUsd();
  const top = d.coins.filter((c) => c.fees > 0).sort((a, b) => b.fees - a.fees).slice(0, 6);
  el.earnRows.replaceChildren(...top.map((c) => h("a.row9", { href: `#coin=${c.token}` }, logo(c, 38),
    h("span.cell.c-name", {}, h("b", { text: c.symbol }), h("small", { text: c.name })),
    h("span.cell.c-cap", {}, h("b", { text: money(c.fees, d.ethUsd) }), h("small", { text: "creator fees" })),
    d.ethUsd && each ? h("span.cell.c-last", {}, h("b", { text: count(Math.floor((c.fees * d.ethUsd) / each)) }), h("small", { text: "replies" })) : null)));
}

// One agent's dashboard. `fresh` clears the screen first.
async function openAgent(id, fresh) {
  const body = $("agentBody");
  if (fresh) {
    body.replaceChildren(h("p.wait", { text: "Loading this agent" }));
    el.chatPanel.hidden = true;
  }
  const { ok, data } = await api(`/api/agent?id=${id}`);
  if (state.view !== "agent" || location.hash !== `#agent=${id}`) return;
  if (!ok) return body.replaceChildren(h("section.card.gl", {}, h("h1", { text: "Agent not shown" }), h("p.sub", { text: data.error || "That agent could not be loaded." }), h("a.btn.g", { href: "#loop", text: "All agents" })));
  const a = data.agent;
  const live = a.status === "confirmed";
  const use = days(data.usage);
  const replies = use.reduce((n, d) => n + d.replies, 0);
  const rate = m.data?.ethUsd || state.cfg.ethUsd;
  const ex = state.cfg.chain.explorer;
  const old = body.querySelector("#aCap");
  const coinCards = live ? (old && !fresh ? [body.querySelector(".a-coin")] : [h("section.card.gl.a-coin", {}, h("header.ch", {}, h("h2", { text: "Its coin" }), h("p.sub", { id: "aCapSub", text: "Reading the coin from Robinhood Chain" })), h("div", { id: "aCap" }))]) : [];
  fill(body,
    h("div.c-head", {}, logo(a, 60), h("div.c-title", {}, h("h1", { text: a.name }), h("p.sub", { text: `$${a.symbol}` })),
      h("div.acts", {}, live ? jump("Chat") : null, a.token ? h("a.btn.g.sm", { href: `#coin=${a.token}`, text: "Coin" }) : null, a.tradeUrl ? h("a.btn.w.sm", { href: a.tradeUrl, target: "_blank", rel: "noopener", text: "Trade" }) : null)),
    live ? null : launchSteps(a),
    h("div.kpis.four", {},
      tile("Fees to spend", usd(a.balance, 2), `about ${count(Math.floor(a.balance / 1e6 / (replyUsd() || 1)))} short replies`),
      tile("Earned in all", money(Number(a.earnedWei) / 1e18, rate), `${num(Number(a.earnedWei) / 1e18)} ETH`),
      tile("Replies, 14 days", count(replies), usd(use.reduce((n, d) => n + d.micro, 0))),
      tile("Status", live ? "Live" : PENDING.includes(a.status) ? "Launching" : "Not launched", `since ${dayClock(a.createdAt / 1000)}`)),
    ...coinCards,
    h("section.card.gl", {}, h("header.ch", {}, h("h2", { text: "Replies per day" }), h("p.sub", { text: "Last 14 days (UTC)" })), h("div", { id: "aUse" })),
    h("section.card.gl", {}, h("header.ch", {}, h("h2", { text: "Fees credited" })), h("ul.hist", {}, ...(data.fees.length
      ? data.fees.map((f) => h("li", {}, h("a", { href: `${ex}/tx/${f.tx}`, target: "_blank", rel: "noopener", text: short(f.tx) }), h("span", { text: `${num(Number(f.wei) / 1e18)} ETH` }), h("b", { text: `+${usd(f.credit)}` })))
      : [h("li.sub", { text: live ? "Pons has not paid out fees for this coin yet. They are credited here when it does." : "Fees arrive once the coin trades." })]))),
    h("section.card.gl", {}, h("header.ch", {}, h("h2", { text: "Instructions" }), h("p.sub", { text: "Written by its creator" })), h("p.said", { text: a.instructions })),
  );
  chart($("aUse"), { kind: "columns", whole: true, empty: "Nobody has asked this agent anything in the last 14 days.", height: 140, label: "Replies per day", data: use.map((d) => ({ ...d, y: d.replies })), x: dayName, y: (v) => String(Math.round(v)), rows: (d) => [[count(d.replies || 0), "replies"], [usd(d.micro || 0), "cost"]], names: ["Day"] });
  el.chatPanel.hidden = !live;
  if (live) showChat({ kind: "agent", agent: a });
  else watchLaunch(a.id);
  if (live && a.token && (fresh || !old)) {
    const r = await api(`/api/coin?token=${a.token}`);
    if (!$("aCap")) return;
    if (!r.ok) return ($("aCapSub").textContent = r.data.error || "The coin could not be read right now.");
    $("aCapSub").textContent = `Market cap ${money(r.data.mcap, r.data.ethUsd)}, ${money(r.data.day.vol, r.data.ethUsd)} traded in 24 hours`;
    capChart($("aCap"), r.data, 220);
  }
}

function launchSteps(a) {
  const at = ["sending", "queued", "submitted", "confirmed"].indexOf(a.status);
  const bad = at < 0;
  return h("section.card.gl", {}, h("header.ch", {}, h("h2", { text: bad ? "The coin did not launch" : "Launching on Pons" })),
    bad ? h("p.note.bad", { text: a.error || "Pons did not launch this coin." })
      : h("ol.steps", {}, ...["Sent to Pons", "Queued", "Transaction sent", "Live"].map((t, i) => h("li", { "data-s": i < at ? "done" : i === at ? "now" : "" }, t))));
}

// Polls a pending launch until Pons gives a final answer.
function watchLaunch(id) {
  if (state.polls.has(id)) return;
  const tick = async () => {
    const a = (await api(`/api/agent?id=${id}`)).data.agent || null;
    if (a && PENDING.includes(a.status)) {
      state.polls.set(id, setTimeout(tick, 2500));
    } else {
      state.polls.delete(id);
      if (a?.status === "confirmed") note(el.launchNote, `${a.name} is live on Pons.`, "ok");
      if (state.view === "loop") loadAgents();
      if (location.hash === `#agent=${id}`) openAgent(id, true);
      return;
    }
    const card = el.mineList.querySelector(`[data-id="${id}"]`);
    if (a && card) card.replaceWith(agentCard(a));
    if (a && location.hash === `#agent=${id}`) openAgent(id);
  };
  state.polls.set(id, setTimeout(tick, 2500));
}

// Turns the chosen file into a 512 px square WebP (or PNG) data URL.
async function pickLogo() {
  state.logo = null;
  drawPreview();
  const file = el.agLogo.files?.[0];
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return note(el.launchNote, "Use a PNG, JPEG or WebP image.", "bad");
  if (file.size > 5 * 1024 * 1024) return note(el.launchNote, "Use an image under 5 MB.", "bad");
  try {
    const bmp = await createImageBitmap(file);
    const side = Math.min(bmp.width, bmp.height);
    const c = document.createElement("canvas");
    c.width = c.height = 512;
    c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 512, 512);
    let url = c.toDataURL("image/webp", 0.9);
    if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/png");
    if (url.length > 1_900_000) url = c.toDataURL("image/jpeg", 0.88);
    state.logo = url;
    drawPreview();
    note(el.launchNote, "");
  } catch {
    note(el.launchNote, "That image could not be read. Try another file.", "bad");
  }
}

function drawPreview() {
  const symbol = el.agSymbol.value.trim().replace(/^\$/, "").toUpperCase();
  el.pvLogo.replaceChildren(logo({ symbol: symbol || "9", logo: state.logo, token: symbol }, 52));
  el.pvName.textContent = el.agName.value.trim() || "Name";
  el.pvSym.textContent = `$${symbol || "SYMBOL"}`;
}

async function launchAgent(ev) {
  ev.preventDefault();
  if (!state.me) return note(el.launchNote, "Sign in to launch an agent.", "bad");
  if (!state.logo) return note(el.launchNote, "Add a logo.", "bad");
  el.launchBtn.disabled = true;
  note(el.launchNote, "Sending the coin to Pons. Pons checks the logo first, which takes a few seconds.");
  try {
    const { status, data } = await api("/api/agents", {
      name: el.agName.value,
      symbol: el.agSymbol.value,
      instructions: el.agInstr.value,
      image: state.logo,
    });
    if (status !== 202) throw new Error(data.error || `The launch failed (${status}).`);
    note(el.launchNote, `${data.agent.name} is queued at Pons. This page updates when the coin is live.`, "ok");
    el.launchForm.reset();
    state.logo = null;
    drawPreview();
    await loadAgents();
    location.hash = `agent=${data.agent.id}`;
  } catch (e) {
    note(el.launchNote, e.message, "bad");
  } finally {
    el.launchBtn.disabled = !(state.me && state.canLaunch);
  }
}

// ---------- wiring ----------
el.walletBtn.onclick = el.walletBtn2.onclick = signIn;
el.signOut.onclick = signOut;
el.composer.onsubmit = send;
el.input.addEventListener("input", () => {
  autoGrow();
  syncSend();
});
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    el.composer.requestSubmit();
  }
});
el.liveOn.addEventListener("change", () => (state.live = el.liveOn.checked));
el.newChat.onclick = () => {
  if (state.busy) state.abort?.abort();
  state.chats.set(keyOf(state.target), []);
  delete el.chatPanel.dataset.drawn;
  showChat(state.target);
};
el.agLogo.addEventListener("change", pickLogo);
el.agName.addEventListener("input", drawPreview);
el.agSymbol.addEventListener("input", drawPreview);
el.launchForm.onsubmit = launchAgent;
el.amt.addEventListener("input", updateEstimate);
el.depForm.onsubmit = deposit;
el.claimForm.onsubmit = (e) => {
  e.preventDefault();
  const hash = el.txh.value.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return note(el.depNote, "Paste the full transaction hash: 0x and 64 characters.", "bad");
  claim(hash);
};
window.addEventListener("hashchange", route);

// A question from the terminal or from Boxy opens the chat and is sent there.
function askIn(q) {
  state.after = q;
  if (location.hash === "#chat") route();
  else location.hash = "chat";
}

const boxy = startBoxy({ ask: askIn });
state.after = askedBefore();
const came = arrive();
(async () => {
  // The link on an agent's coin points at /app?agent=<id>.
  const fromCoin = new URLSearchParams(location.search).get("agent");
  if (fromCoin && /^[0-9a-f]{16}$/.test(fromCoin)) history.replaceState(null, "", `/app#agent=${fromCoin}`);
  startMarket({
    view: () => state.view,
    explorer: () => state.cfg?.chain.explorer || "https://robinhoodchain.blockscout.com",
    ask: askIn,
  });
  const wallet = { view: () => state.view, explorer: () => state.cfg?.chain.explorer || "https://robinhoodchain.blockscout.com", pickProvider, ensureChain, walletError };
  startNine(wallet);
  startDuel({ view: () => state.view });
  // The one wallet this browser has, if there is no choice to make. Asking it who is connected opens nothing.
  startTrade({ ...wallet, quietProvider: () => state.provider || (announced.length === 1 ? announced[0].provider : announced.length ? null : window.ethereum) });
  drawPreview();
  try {
    await loadConfig();
  } catch {
    $("pulse").className = "pulse bad";
    $("pulseText").textContent = "This page could not reach 9box.run. Reload to try again.";
    came?.reveal();
    return;
  }
  onMarket(drawEarners);
  await route();
  came?.reveal();
  await refreshMe();
  loadAgents();
  const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
  if (pending && state.me && pending.address.toLowerCase() === state.me.address.toLowerCase()) claim(pending.hash);
})();
