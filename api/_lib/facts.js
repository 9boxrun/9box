// Live Pons numbers handed to Claude with a question, as plain lines inside the system prompt.
import { SITE_URL } from "./config.js";
import { coin, market } from "./market.js";

// In production the public endpoint's CDN copy is quicker than a scan in a cold function.
async function load(path, direct) {
  if (process.env.VERCEL_ENV === "production") {
    try {
      const r = await fetch(SITE_URL + path, { signal: AbortSignal.timeout(6_000) });
      if (r.ok) return await r.json();
    } catch {}
  }
  let timer;
  try {
    return await Promise.race([direct(), new Promise((_, no) => (timer = setTimeout(() => no(new Error("timed out")), 15_000)))]);
  } finally {
    clearTimeout(timer);
  }
}

const usd = (eth, rate) => {
  if (!rate) return `${eth} ETH`;
  const v = eth * rate;
  return `$${v >= 1 ? Math.round(v).toLocaleString("en-US") : v.toPrecision(3)}`;
};
const pct = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const ago = (now, t) => {
  const m = Math.max(0, Math.round((now - t) / 60));
  return m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const when = (t) => `${new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const line = (c, rate) =>
  `${c.symbol} (${c.name}): price ${usd(c.price, rate)}, market cap ${usd(c.mcap, rate)}, volume ${usd(c.vol, rate)}, ${c.trades} trades (${c.buys} buys), ${pct(c.change)}`;

export function marketFacts(m) {
  const r = m.ethUsd;
  return [
    `Pons, ETH-paired coins, the 24 hours up to ${when(m.at)}. ${r ? `ETH is $${Math.round(r)}.` : ""}`,
    `Totals: volume ${usd(m.totals.vol, r)}, ${m.totals.trades} trades, ${m.totals.coins} coins traded, ${m.totals.launches} launches, ${usd(m.totals.fees, r)} paid out in creator fees.`,
    "Most traded:",
    ...m.coins.slice(0, 25).map((c) => line(c, r)),
    "Newest launches:",
    ...m.fresh.slice(0, 12).map((c) => `${line(c, r)}, launched ${ago(m.at, c.launchedAt)}`),
  ].join("\n");
}

export function coinFacts(c) {
  const r = c.ethUsd;
  const p = c.chart.points;
  const step = Math.max(1, Math.ceil(p.length / 24));
  return [
    `${c.name} ($${c.symbol}) on Pons at ${when(c.at)}. ${r ? `ETH is $${Math.round(r)}.` : ""}`,
    c.description ? `Its creator describes it as: ${c.description}` : "",
    `Price ${usd(c.price, r)}, market cap ${usd(c.mcap, r)}, supply ${c.supply.toLocaleString("en-US")}. ${pct(c.change)} over 24 hours${c.launchedAt && c.at - c.launchedAt < 86_400 ? " (since launch)" : ""}.`,
    `Last 24 hours: volume ${usd(c.day.vol, r)}, ${c.day.trades} trades, ${c.day.buys} buys.`,
    c.launchedAt ? `Launched ${when(c.launchedAt)}, ${ago(c.at, c.launchedAt)}.` : "Launched more than three months ago.",
    `Each trade pays a ${c.feeBps / 100}% fee, of which the creator gets ${c.creatorShareBps / 100}%${c.taxBps ? `, plus a ${c.taxBps / 100}% creator tax` : ""}. Creator fees paid out so far: ${usd(c.fees.paid, r)}. Waiting to be paid out: ${usd(c.fees.waiting, r)}.`,
    `Price history: ${p.filter((_, i) => i % step === 0 || i === p.length - 1).map((x) => `${when(x.t).slice(5, 16)} ${usd(x.c, r)}`).join("; ")}`,
    `Latest trades: ${c.tape.slice(0, 12).map((t) => `${t.buy ? "buy" : "sell"} ${usd(t.eth, r)} ${ago(c.at, t.t)}`).join("; ")}`,
  ].filter(Boolean).join("\n");
}

// `want` is {market: true} or {coin: "0x…"}. Never throws: without data the chat still works.
export async function facts(want) {
  try {
    if (want.coin) return coinFacts(await load(`/api/coin?token=${want.coin}`, () => coin(want.coin)));
    if (want.market) return marketFacts(await load("/api/market", () => market()));
    return null;
  } catch (e) {
    console.error("live data unavailable for chat", e?.shortMessage || e?.message);
    return "";
  }
}
