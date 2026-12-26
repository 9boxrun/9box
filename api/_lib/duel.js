// Duels: two sides of nine Pons coins. The starting prices are read from the pools at one block, the
// live score from the pools now, and the final score from the last trade each pool had before the
// 24 hours were over. Every one of those numbers can be read from the chain again by anyone.
import { createHash } from "node:crypto";
import { encodeAbiParameters, keccak256, parseAbi } from "viem";
import { LENGTH, SIDE, ahead, isId, score } from "../../shared/duel.js";
import { rude } from "../../shared/names.js";
import { PONS } from "./config.js";
import { EV, FACTORY_ABI, HOOK_ABI, MULTICALL, NATIVE, SPAN, TOKEN_ABI, chain, clean, isLogo, logs, poolIdOf, priceOfSqrt } from "./market.js";

const PER_DAY = 2_000; // duels everyone together can start in a day (UTC)
const RULES_AGE = 3 * 3600; // the oldest nine of the rules a duel may start against
const refuse = (message, status = 400) => Object.assign(new Error(message), { status });
const sig = (v, d) => (v ? Number(v.toPrecision(d)) : 0);
const round = (v) => Number(v.toFixed(5)) || 0;

// A pool's price sits in the pool manager's storage: mapping slot 6, first word, lowest 160 bits.
const STORAGE_ABI = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const slotOf = (pool) => keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [pool, 6n]));

// ETH per coin for each pool, read at one block. Pools that can't be read are left out.
export async function spot(client, pools, blockNumber) {
  const list = [...new Set(pools)];
  const r = await client.multicall({
    multicallAddress: MULTICALL,
    batchSize: 0,
    ...(blockNumber && { blockNumber }),
    contracts: list.map((p) => ({ address: PONS.poolManager, abi: STORAGE_ABI, functionName: "extsload", args: [slotOf(p)] })),
  });
  const out = new Map();
  list.forEach((p, i) => {
    const root = r[i].result ? BigInt(r[i].result) & ((1n << 160n) - 1n) : 0n;
    if (root) out.set(p, priceOfSqrt(root));
  });
  return out;
}

// What the chain says about each coin. Throws unless all of them are Pons coins paired with ETH.
async function describeAll(client, tokens) {
  const read = TOKEN_ABI.filter((f) => ["name", "symbol", "logo"].includes(f.name));
  const r = await client.multicall({
    multicallAddress: MULTICALL,
    batchSize: 0,
    contracts: tokens.flatMap((t) => [{ address: PONS.factory, abi: FACTORY_ABI, functionName: "hookOf", args: [t] }, ...read.map((f) => ({ address: t, abi: [f], functionName: f.name }))]),
  });
  const coins = tokens.map((token, i) => {
    const [hook, name, symbol, logo] = r.slice(i * 4, i * 4 + 4).map((x) => x.result);
    if (!hook || hook.toLowerCase() === NATIVE) throw refuse("One of these is not a Pons coin. Pick another one.");
    if (rude(name, symbol)) throw refuse("One of these coins has a name that is not shown in duels. Pick another one.");
    return { token, hook, pool: poolIdOf(token, hook), name: clean(name, 40) || "Unnamed", symbol: clean(symbol, 14) || "?", art: isLogo(logo) ? logo : null };
  });
  const recs = await client.multicall({
    multicallAddress: MULTICALL,
    batchSize: 0,
    contracts: coins.map((c) => ({ address: c.hook, abi: HOOK_ABI, functionName: "launches", args: [c.pool] })),
  });
  coins.forEach((c, i) => {
    const rec = recs[i].result;
    if (!rec?.[0] || rec[3].toLowerCase() !== NATIVE) throw refuse(`${c.symbol} is not paired with ETH, so it can't be in a duel.`);
    delete c.hook;
  });
  return coins;
}

export function parsePicks(v) {
  if (!Array.isArray(v) || v.length !== SIDE) return null;
  const list = v.map((t) => (typeof t === "string" && /^0x[0-9a-fA-F]{40}$/.test(t) ? t.toLowerCase() : null));
  return list.every(Boolean) && new Set(list).size === SIDE ? list : null;
}

// The same nine against the same side within a minute is the same duel, so a double tap makes one.
const idOf = (picks, vs, at) => createHash("sha256").update([...picks].sort().join() + (vs || "") + Math.floor(at / 60)).digest("hex").slice(0, 12);

// Starts a duel. `rules` gives today's nine by the rules when none was kept recently.
export async function startDuel(db, { picks, vs }, { client = chain(), rules } = {}) {
  const mine = parsePicks(picks);
  if (!mine) throw refuse("Pick nine different coins.");
  if (vs != null && !isId(vs)) throw refuse("That duel does not exist.", 404);
  let theirs;
  if (vs) {
    const other = await db.duel(vs);
    if (!other) throw refuse("That duel does not exist.", 404);
    theirs = other.a.map((c) => c.token);
  } else {
    const kept = await db.kept("nine");
    theirs = kept && Date.now() / 1000 - kept.at < RULES_AGE ? kept.value : (await rules()).picks.map((c) => c.token);
    if (theirs.length !== SIDE) throw refuse("Fewer than nine coins pass the rules right now. Answer someone's duel instead, or come back later.", 409);
  }
  if ([...mine].sort().join() === [...theirs].sort().join()) throw refuse("Both sides have the same nine coins. Change at least one.");
  const day = `duels:${new Date().toISOString().slice(0, 10)}`;
  if (!(await db.takeFree(day, PER_DAY))) throw refuse("Today's duels are all taken. New ones open at midnight UTC.", 429);
  try {
    const tokens = [...new Set([...mine, ...theirs])];
    // One block for everything, two behind the newest so that every node behind the RPC has it.
    const tip = await client.getBlockNumber();
    const [coins, block] = await Promise.all([describeAll(client, tokens), client.getBlock({ blockNumber: tip - 2n })]);
    const prices = await spot(client, coins.map((c) => c.pool), block.number);
    const by = new Map(coins.map((c) => [c.token, { ...c, price: sig(prices.get(c.pool), 10) }]));
    const none = coins.find((c) => !(prices.get(c.pool) > 0));
    if (none) throw refuse(`${none.symbol} has no price right now. Pick another coin.`);
    const at = Number(block.timestamp);
    const duel = { id: idOf(mine, vs, at), vs: vs || null, at, block: Number(block.number), a: mine.map((t) => by.get(t)), b: theirs.map((t) => by.get(t)) };
    if (!(await db.addDuel(duel))) await db.giveFree(day);
    return duel.id;
  } catch (e) {
    await db.giveFree(day);
    throw e;
  }
}

// The last block whose time is not after `sec`. `from` is a block known to be earlier.
export async function blockAt(client, sec, from) {
  const tip = await client.getBlock();
  if (Number(tip.timestamp) <= sec) throw refuse("That moment has not been reached yet.", 409);
  const start = await client.getBlock({ blockNumber: from });
  const time = async (n) => Number((await client.getBlock({ blockNumber: n })).timestamp);
  let [lo, hi] = [from, tip.number];
  // Blocks come at a steady pace, so a guess lands close. Two probes around it save most of the search.
  const pace = Number(tip.number - from) / Math.max(1, Number(tip.timestamp - start.timestamp));
  const guess = from + BigInt(Math.round((sec - Number(start.timestamp)) * pace));
  for (const [n, keep] of await Promise.all([guess - 3_000n, guess + 3_000n].filter((n) => n > lo && n < hi).map(async (n) => [n, (await time(n)) <= sec]))) {
    if (keep && n > lo) lo = n;
    if (!keep && n < hi) hi = n;
  }
  // Four probes at a time cut what is left to a fifth.
  while (hi - lo > 1n) {
    const step = (hi - lo) / 5n || 1n;
    const at = [1n, 2n, 3n, 4n].map((i) => lo + i * step).filter((n) => n < hi);
    const seen = await Promise.all(at.map(async (n) => [n, (await time(n)) <= sec]));
    const before = seen.filter(([, ok]) => ok).at(-1);
    const after = seen.find(([, ok]) => !ok);
    if (before) lo = before[0];
    if (after) hi = after[0];
  }
  return lo;
}

// Closing prices: the last trade in each pool up to the end. A pool nobody traded kept its price.
export async function closing(client, d) {
  const end = await blockAt(client, d.at + LENGTH, BigInt(d.block));
  const out = new Map();
  for (const c of [...d.a, ...d.b]) out.set(c.pool, c.price);
  const left = new Set(out.keys());
  for (let to = end; to > BigInt(d.block) && left.size; to -= SPAN) {
    const from = to - SPAN + 1n > BigInt(d.block) ? to - SPAN + 1n : BigInt(d.block) + 1n;
    const found = await logs(client, { address: PONS.poolManager, event: EV.swap, args: { id: [...left] } }, from, to);
    found.sort((x, y) => Number(x.blockNumber - y.blockNumber) || x.logIndex - y.logIndex);
    for (const l of found) {
      const pool = l.args.id.toLowerCase();
      out.set(pool, sig(priceOfSqrt(l.args.sqrtPriceX96), 10));
      left.delete(pool);
    }
  }
  return { block: Number(end), prices: Object.fromEntries(out) };
}

// Both sides with a price now (or at the end) and the change since the start.
export function scored(d, prices, now) {
  const side = (coins) => coins.map((c) => {
    const price = prices.get(c.pool) || c.price;
    return { token: c.token, name: c.name, symbol: c.symbol, logo: !!c.art, from: c.price, price: sig(price, 10), change: round(price / c.price - 1) };
  });
  const [a, b] = [side(d.a), side(d.b)];
  const total = { a: round(score(a)), b: round(score(b)) };
  return { id: d.id, vs: d.vs, at: d.at, ends: d.at + LENGTH, block: d.block, now, final: !!d.final, endBlock: d.final?.block || null, a, b, score: total, lead: ahead(total.a, total.b) };
}

const over = (d, now) => now > d.at + LENGTH + 2;

// Duels with their scores. At most `settle` finished ones are closed on the way; the others wait for the next look.
export async function withScores(db, list, { client = chain(), settle = 2 } = {}) {
  let now = Math.floor(Date.now() / 1000);
  let todo = settle;
  for (const d of list) {
    if (d.final || !over(d, now) || todo-- <= 0) continue;
    d.final = await closing(client, d);
    await db.closeDuel(d.id, d.final);
  }
  const open = list.filter((d) => !d.final);
  const prices = open.length ? await spot(client, open.flatMap((d) => [...d.a, ...d.b].map((c) => c.pool))) : new Map();
  now = Math.floor(Date.now() / 1000);
  return list.filter((d) => d.final || !over(d, now)).map((d) => scored(d, d.final ? new Map(Object.entries(d.final.prices)) : prices, now));
}
