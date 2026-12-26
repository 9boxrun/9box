// The nine picks: open rules over the last 24 hours of Pons trades, plus one live check of what it
// costs to buy each coin and sell it straight back. Nothing is chosen by hand, and the numbers
// behind every pick are sent along so the app can show them.
import { parseAbi } from "viem";
import { MAX_WEI, PICKS, QUOTER, poolKey } from "../../shared/basket.js";
import { rude } from "../../shared/names.js";
import { NINEBOX_TOKEN, PONS, leaveOut } from "./config.js";
import { chain, describe, market, MULTICALL } from "./market.js";
import { store } from "./store.js";

export const RULES = Object.freeze({
  trades: 80, // in 24 hours
  volume: 3, // ETH in 24 hours
  age: 6 * 3600, // seconds since launch
  mcap: 4, // ETH
  drop: -0.5, // price change over the window
  rise: 9,
  sells: 0.25, // part of the trades that are sells
  test: 50_000_000_000_000_000n, // 0.05 ETH, bought and sold back
  cost: 0.12, // most that round trip may lose
});

const QUOTER_ABI = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);

// Amounts out for a list of { token, hook, amount, sell }, null where the pool can't fill it.
export async function quotes(client, list) {
  if (!list.length) return [];
  const r = await client.multicall({
    multicallAddress: MULTICALL,
    batchSize: 0,
    contracts: list.map((q) => ({
      address: QUOTER,
      abi: QUOTER_ABI,
      functionName: "quoteExactInputSingle",
      args: [{ poolKey: poolKey(q.token, q.hook || PONS.hook), zeroForOne: !q.sell, exactAmount: q.amount, hookData: "0x" }],
    })),
  });
  return r.map((x) => x.result?.[0] || null);
}

// The rules that need only the market table.
export function eligible(coins, now, skip = new Set()) {
  const names = new Set();
  return [...coins]
    .sort((a, b) => b.vol - a.vol)
    .filter((c) => {
      const symbol = c.symbol.toUpperCase();
      // Of coins that share a ticker only the most traded one counts, whether or not it passes.
      const copy = names.has(symbol);
      names.add(symbol);
      return (
        !copy &&
        !skip.has(c.token) &&
        !rude(c.name, c.symbol) &&
        c.trades >= RULES.trades &&
        c.vol >= RULES.volume &&
        c.mcap >= RULES.mcap &&
        c.change >= RULES.drop &&
        c.change <= RULES.rise &&
        1 - c.buys / c.trades >= RULES.sells &&
        (!c.launchedAt || now - c.launchedAt >= RULES.age)
      );
    });
}

// Ranks by the average of three places: volume, number of trades, and lowest cost to get out.
export function rank(coins) {
  const place = (key, dir) => {
    const order = [...coins].sort((a, b) => dir * (a[key] - b[key]));
    return (c) => order.indexOf(c) + 1;
  };
  const by = [place("vol", -1), place("trades", -1), place("cost", 1)];
  return coins
    .map((c) => ({ ...c, places: by.map((f) => f(c)) }))
    .map((c) => ({ ...c, score: c.places.reduce((a, b) => a + b, 0) / 3 }))
    .sort((a, b) => a.score - b.score || b.vol - a.vol);
}

let homeCache = null;
export async function home(client = chain(), token = NINEBOX_TOKEN) {
  if (!token) return null;
  if (homeCache?.token !== token) homeCache = await describe(token, { client });
  return homeCache;
}

export async function nine({ client = chain(), usd, skip = [], token = NINEBOX_TOKEN } = {}) {
  const m = await market(usd ? { client, usd } : { client });
  const own = await home(client, token);
  const list = eligible(m.coins, m.at, new Set([...skip, token].filter(Boolean)));
  const bought = await quotes(client, list.map((c) => ({ token: c.token, amount: RULES.test })));
  const sold = await quotes(client, list.map((c, i) => ({ token: c.token, amount: bought[i] || 1n, sell: true })));
  const good = list
    .map((c, i) => ({ ...c, cost: bought[i] && sold[i] ? 1 - Number(sold[i]) / Number(RULES.test) : 1 }))
    .filter((c) => c.cost <= RULES.cost);
  return {
    at: m.at,
    ethUsd: m.ethUsd,
    looked: m.coins.length,
    passed: good.length,
    picks: rank(good).slice(0, PICKS).map((c) => ({ ...c, cost: Number(c.cost.toFixed(4)), score: Number(c.score.toFixed(2)) })),
    home: own,
  };
}

// The nine as the site shows them, for everyone the same.
// Coins launched by agents here pay fees to 9box.run, so they are never picked. The same goes for
// coins the people behind the site have a stake in.
export async function today() {
  const db = store();
  const ours = db ? await db.agents({ limit: 200 }).then((a) => a.map((x) => x.token?.toLowerCase()), () => []) : [];
  const d = await nine({ skip: [...ours.filter(Boolean), ...leaveOut()] });
  // A duel against the rules starts from the nine kept here, without reading the whole day again.
  if (d.picks.length) await db?.keep("nine", d.picks.map((c) => c.token)).catch((e) => console.error("nine not kept", e?.message));
  return d;
}

// "0xabc…:1000,0xdef…:2000" becomes the legs to price.
export function parseLegs(text) {
  const legs = String(text || "").split(",").map((x) => /^(0x[0-9a-fA-F]{40}):([1-9][0-9]{0,24})$/.exec(x));
  if (!legs[0] || legs.length > PICKS + 1 || legs.some((x) => !x)) return null;
  const out = legs.map((x) => ({ token: x[1].toLowerCase(), amount: BigInt(x[2]) }));
  return out.some((l) => l.amount > MAX_WEI) || new Set(out.map((l) => l.token)).size !== out.length ? null : out;
}

// Prices the legs, and says how far each one moves its pool: the same trade a thousandth the size is the yardstick.
export async function priceLegs(legs, { client = chain(), token = NINEBOX_TOKEN } = {}) {
  const own = legs.some((l) => l.token === token) ? await home(client, token) : null;
  const hook = (l) => (own && l.token === token ? own.hook : PONS.hook);
  const small = legs.map((l) => (l.amount / 1000n > 0n ? l.amount / 1000n : 1n));
  const r = await quotes(client, [
    ...legs.map((l) => ({ token: l.token, hook: hook(l), amount: l.amount })),
    ...legs.map((l, i) => ({ token: l.token, hook: hook(l), amount: small[i] })),
  ]);
  return legs.map((l, i) => {
    const out = r[i];
    const tiny = r[legs.length + i];
    const move = out && tiny ? 1 - Number(out) / Number(l.amount) / (Number(tiny) / Number(small[i])) : null;
    return { token: l.token, hook: hook(l), out: out ? String(out) : null, move: move == null ? null : Number(Math.max(0, move).toFixed(4)) };
  });
}
