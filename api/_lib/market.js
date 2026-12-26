// Pons market data, read straight from Robinhood Chain: launches, trades, prices and creator fees.
//
// Nothing here is stored. Each server instance keeps the last 24 hours in memory: the first
// request scans the day (a few seconds), later ones read only the blocks since. The endpoints
// put a short CDN cache in front, so visitors rarely wait for a scan.
//
// Only coins paired with ETH are covered. Pons also pairs coins with other tokens; adding
// those volumes up would need a price for each of them.
import { createPublicClient, encodeAbiParameters, http, keccak256, parseAbi, parseAbiItem } from "viem";
import { PONS, rpcUrl } from "./config.js";
import { ethUsd } from "./price.js";

const DAY = 86_400;
export const isLogo = (v) => typeof v === "string" && v.length < 500 && /^(ipfs:\/\/[A-Za-z0-9]{40,80}$|https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/)/i.test(v);
export const NATIVE = "0x0000000000000000000000000000000000000000";
export const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const REFRESH_MS = 8_000;
export const SPAN = 99_999n; // the RPC takes at most 100,000 blocks for a query over many pools
const SEC_PER_BLOCK = 0.114; // only a first guess; block timestamps set the real window
const E18 = 1e18;

export const EV = {
  launched: parseAbiItem("event TokenLaunchedInstant(address indexed token, address indexed deployer, address indexed pairToken, uint256 launchConfigId, uint256 positionId, int24 startTick)"),
  registered: parseAbiItem("event PoolRegistered(bytes32 indexed poolId, address memecoin, address quoteToken, address creator)"),
  fee: parseAbiItem("event HookFeeCollected(bytes32 indexed poolId, address currency, uint256 feeAmount, uint256 taxAmount)"),
  swept: parseAbiItem("event PoolFeesSwept(bytes32 indexed poolId, uint256 protocolAmount, uint256 buybackAmount, uint256 creatorAmount, uint256 tokensLocked)"),
  swap: parseAbiItem("event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)"),
};
export const HOOK_ABI = parseAbi([
  "function launches(bytes32 poolId) view returns (bool registered, bool memecoinIsCurrency0, address memecoin, address quoteToken, address creator, address buybackCreatorRecipient, uint16 creatorTaxBps, uint16 protocolFeeShareBps, uint16 buybackBurnBps, uint16 hookFeeBps, uint16 maxInternalPriceImpactBps, bool buybackEnabled, uint64 buybackVestingSeconds)",
  "function pendingFees(bytes32 poolId, address currency) view returns (uint256)",
  "function pendingCreatorTax(bytes32 poolId, address currency) view returns (uint256)",
]);
export const FACTORY_ABI = parseAbi(["function hookOf(address token) view returns (address)"]);
export const TOKEN_ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function logo() view returns (string)",
  "function description() view returns (string)",
  "function totalSupply() view returns (uint256)",
]);

// The public RPC refuses bursts, so at most five requests run at once, and a refused one
// backs off (0.3 s, 0.6 s, 1.2 s ...) while it holds its place in the queue.
const MAX_PARALLEL = 5;
function paced(transport) {
  let active = 0;
  const waiting = [];
  return (args) => {
    const t = transport(args);
    return {
      ...t,
      request: async (body) => {
        if (active >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
        else active++;
        try {
          return await t.request(body);
        } finally {
          const next = waiting.shift();
          if (next) next();
          else active--;
        }
      },
    };
  };
}

let pc;
export const chain = () => (pc ??= createPublicClient({ transport: paced(http(rpcUrl(), { timeout: 20_000, retryCount: 6, retryDelay: 300 })) }));

// ---------- reading ----------

// Runs `fn` over `items`, at most `n` at a time, keeping order.
async function each(items, fn, n = 8) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

// getLogs that halves the range whenever the RPC says the answer is too big.
export async function logs(client, query, from, to) {
  if (to < from) return [];
  try {
    return await client.getLogs({ ...query, fromBlock: from, toBlock: to });
  } catch (e) {
    const why = `${e?.details || ""} ${e?.message || ""}`;
    if (!/exceeds limit|too large/i.test(why) || to - from < 10n) throw e;
    const mid = (from + to) / 2n;
    const [a, b] = [await logs(client, query, from, mid), await logs(client, query, mid + 1n, to)];
    return a.concat(b);
  }
}

function spans(from, to, size = SPAN) {
  const out = [];
  for (let a = from; a <= to; a += size) out.push([a, a + size - 1n < to ? a + size - 1n : to]);
  return out;
}

// Logs carry no time, so block times are read at intervals and interpolated between them.
export function timeline() {
  const known = []; // [block, seconds], ascending
  const add = (block, sec) => {
    const b = Number(block);
    let i = known.length;
    while (i && known[i - 1][0] >= b) i--;
    if (known[i]?.[0] !== b) known.splice(i, 0, [b, Number(sec)]);
  };
  const at = (block) => {
    const b = Number(block);
    if (!known.length) return 0;
    let hi = known.findIndex(([k]) => k >= b);
    if (hi === -1) return known.at(-1)[1];
    if (hi === 0) return known[0][1];
    const [b0, t0] = known[hi - 1];
    const [b1, t1] = known[hi];
    return Math.round(t0 + ((t1 - t0) * (b - b0)) / (b1 - b0));
  };
  const fill = async (client, from, to, step) => {
    const want = [];
    for (let b = Number(from); b < Number(to); b += step) {
      const near = known.some(([k]) => Math.abs(k - b) < step / 2);
      if (!near) want.push(b);
    }
    const got = await each(want, (b) => client.getBlock({ blockNumber: BigInt(b) }));
    got.forEach((x) => add(x.number, x.timestamp));
  };
  return { add, at, fill, known };
}

// Names come from whoever launched the coin: drop control and direction characters, cap the length.
export const clean = (v, max) =>
  typeof v === "string"
    ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";

export const poolIdOf = (token, hook = PONS.hook, tickSpacing = 200) =>
  keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [NATIVE, token, 0, tickSpacing, hook],
    ),
  );

// ETH per coin. ETH sorts first in every pair, and both sides have 18 decimals.
export const priceOfSqrt = (sqrtPriceX96) => 1 / (Number(sqrtPriceX96) / 2 ** 96) ** 2;
export const priceOfTick = (tick) => 1.0001 ** -Number(tick);

function toTrade(log, times) {
  const a = Number(log.args.amount0) / E18; // the trader's side: negative means they paid ETH
  return {
    pool: log.args.id.toLowerCase(),
    block: Number(log.blockNumber),
    i: log.logIndex,
    t: times.at(log.blockNumber),
    buy: a < 0,
    eth: Math.abs(a),
    coins: Math.abs(Number(log.args.amount1)) / E18,
    price: priceOfSqrt(log.args.sqrtPriceX96),
    tx: log.transactionHash,
  };
}

// ---------- the last 24 hours, kept in memory ----------

export function newState() {
  return { head: 0n, at: 0, times: timeline(), trades: [], launches: [], sweeps: [], pools: new Map(), meta: new Map() };
}
let S = newState();
let running = null;

// Pools seen trading but launched before the window: ask the hook which coin they are.
async function loadPools(s, client, ids) {
  const missing = ids.filter((id) => !s.pools.has(id));
  const groups = [];
  for (let i = 0; i < missing.length; i += 150) groups.push(missing.slice(i, i + 150));
  await each(groups, async (g) => {
    const r = await client.multicall({
      multicallAddress: MULTICALL,
      batchSize: 0,
      contracts: g.map((id) => ({ address: PONS.hook, abi: HOOK_ABI, functionName: "launches", args: [id] })),
    });
    g.forEach((id, i) => {
      const v = r[i].result;
      if (v?.[0]) s.pools.set(id, { token: v[2].toLowerCase(), quote: v[3].toLowerCase() });
    });
  });
}

async function loadMeta(s, client, tokens) {
  const missing = [...new Set(tokens)].filter((t) => !s.meta.has(t));
  const groups = [];
  for (let i = 0; i < missing.length; i += 60) groups.push(missing.slice(i, i + 60));
  await each(groups, async (g) => {
    const r = await client.multicall({
      multicallAddress: MULTICALL,
      batchSize: 0,
      contracts: g.flatMap((address) => TOKEN_ABI.map((f) => ({ address, abi: [f], functionName: f.name }))),
    });
    g.forEach((t, i) => {
      const [name, symbol, logo, description, supply] = r.slice(i * 5, i * 5 + 5).map((x) => x.result);
      s.meta.set(t, {
        name: clean(name, 40) || "Unnamed",
        symbol: clean(symbol, 14) || "?",
        logo: isLogo(logo),
        description: clean(description, 400),
        supply: supply ? Number(supply) / E18 : 0,
      });
    });
  });
}

async function scan(s, client) {
  const tip = await client.getBlock();
  const head = tip.number - 1n;
  s.times.add(tip.number, tip.timestamp);
  const cold = s.head === 0n;
  const from = cold ? head - BigInt(Math.round((DAY * 1.03) / SEC_PER_BLOCK)) : s.head + 1n;
  if (from > head) return;

  const [parts, launched, registered, swept] = await Promise.all([
    // Which ETH pools traded in each stretch, then those pools' trades.
    each(spans(from, head), async ([a, b]) => {
      const fees = await logs(client, { address: PONS.hook, event: EV.fee }, a, b);
      const ids = [...new Set(fees.filter((l) => l.args.currency.toLowerCase() === NATIVE).map((l) => l.args.poolId))];
      return ids.length ? logs(client, { address: PONS.poolManager, event: EV.swap, args: { id: ids } }, a, b) : [];
    }),
    each(spans(from, head, 260_000n), ([a, b]) => logs(client, { address: PONS.factory, event: EV.launched }, a, b)),
    logs(client, { address: PONS.hook, event: EV.registered }, from, head),
    logs(client, { address: PONS.hook, event: EV.swept }, from, head),
    s.times.fill(client, from, tip.number, 64_000),
  ]);

  for (const l of registered) s.pools.set(l.args.poolId.toLowerCase(), { token: l.args.memecoin.toLowerCase(), quote: l.args.quoteToken.toLowerCase() });
  const poolOf = new Map(registered.map((l) => [l.args.memecoin.toLowerCase(), l.args.poolId.toLowerCase()]));
  for (const l of launched.flat()) {
    if (l.args.pairToken.toLowerCase() !== NATIVE) continue;
    const token = l.args.token.toLowerCase();
    if (!poolOf.has(token)) continue;
    s.launches.push({ token, pool: poolOf.get(token), t: s.times.at(l.blockNumber), open: priceOfTick(l.args.startTick), deployer: l.args.deployer.toLowerCase() });
  }
  const fresh = parts.flat().map((l) => toTrade(l, s.times));
  await loadPools(s, client, [...new Set([...fresh.map((t) => t.pool), ...swept.map((l) => l.args.poolId.toLowerCase())])]);
  for (const l of swept) {
    const pool = l.args.poolId.toLowerCase();
    if (s.pools.get(pool)?.quote === NATIVE) s.sweeps.push({ pool, t: s.times.at(l.blockNumber), eth: Number(l.args.creatorAmount) / E18 });
  }
  s.trades.push(...fresh.filter((t) => s.pools.has(t.pool)));
  s.head = head;

  const since = Number(tip.timestamp) - DAY;
  s.trades = s.trades.filter((x) => x.t >= since).sort((a, b) => a.block - b.block || a.i - b.i);
  s.launches = s.launches.filter((x) => x.t >= since);
  s.sweeps = s.sweeps.filter((x) => x.t >= since);
}

// ---------- shaping ----------

const sig = (v, d = 6) => (v ? Number(v.toPrecision(d)) : 0);

// One row per ETH coin that traded or launched in the window.
export function rows(s, now) {
  const since = now - DAY;
  const by = new Map();
  const row = (pool, token) => {
    let r = by.get(pool);
    if (!r) by.set(pool, (r = { pool, token, vol: 0, trades: 0, buys: 0, price: 0, open: 0, launchedAt: null, fees: 0, hours: new Array(24).fill(0) }));
    return r;
  };
  for (const l of s.launches) {
    const r = row(l.pool, l.token);
    r.launchedAt = l.t;
    r.open = r.price = l.open;
  }
  for (const t of s.trades) {
    const r = row(t.pool, s.pools.get(t.pool).token);
    if (!r.open) r.open = t.price; // older coins: change is measured from the first trade in the window
    r.price = t.price;
    r.vol += t.eth;
    r.trades++;
    if (t.buy) r.buys++;
    r.hours[Math.min(23, Math.max(0, Math.floor((t.t - since) / 3600)))] = t.price;
  }
  for (const w of s.sweeps) if (by.has(w.pool)) by.get(w.pool).fees += w.eth;
  return [...by.values()];
}

function spark(r) {
  let last = r.open;
  const start = r.launchedAt == null ? 0 : r.hours.findIndex((v) => v > 0);
  return r.hours.slice(Math.max(0, start)).map((v) => sig((last = v || last), 4));
}

export function summarize(s, now, usd) {
  const all = rows(s, now);
  const view = (r) => {
    const m = s.meta.get(r.token) || { name: "Unnamed", symbol: "?", logo: false, supply: 0 };
    return {
      token: r.token,
      name: m.name,
      symbol: m.symbol,
      logo: m.logo,
      price: sig(r.price),
      mcap: sig(r.price * m.supply),
      change: r.open ? sig(r.price / r.open - 1, 4) : 0,
      vol: sig(r.vol),
      trades: r.trades,
      buys: r.buys,
      fees: sig(r.fees),
      launchedAt: r.launchedAt,
      spark: spark(r),
    };
  };
  const since = now - DAY;
  const hours = Array.from({ length: 24 }, (_, i) => ({ t: since + i * 3600, vol: 0, trades: 0, launches: 0 }));
  const slot = (t) => hours[Math.min(23, Math.max(0, Math.floor((t - since) / 3600)))];
  for (const t of s.trades) {
    const h = slot(t.t);
    h.vol += t.eth;
    h.trades++;
  }
  for (const l of s.launches) slot(l.t).launches++;
  hours.forEach((h) => (h.vol = sig(h.vol)));
  return {
    at: now,
    block: Number(s.head),
    ethUsd: usd,
    totals: {
      vol: sig(s.trades.reduce((a, t) => a + t.eth, 0)),
      trades: s.trades.length,
      buys: s.trades.filter((t) => t.buy).length,
      coins: all.filter((r) => r.trades).length,
      launches: s.launches.length,
      fees: sig(s.sweeps.reduce((a, w) => a + w.eth, 0)),
    },
    hours,
    coins: [...all].sort((a, b) => b.vol - a.vol).slice(0, 80).map(view),
    fresh: all.filter((r) => r.launchedAt).sort((a, b) => b.launchedAt - a.launchedAt).slice(0, 40).map(view),
    tape: s.trades.slice(-60).reverse().map((t) => {
      const token = s.pools.get(t.pool).token;
      return { id: `${t.tx}:${t.i}`, t: t.t, token, symbol: s.meta.get(token)?.symbol || "?", buy: t.buy, eth: sig(t.eth), coins: sig(t.coins), tx: t.tx };
    }),
  };
}

export async function market({ client = chain(), usd = () => ethUsd() } = {}) {
  if (Date.now() - S.at > REFRESH_MS) {
    running ??= (async () => {
      const s = S.head && Date.now() - S.at < 20 * 3600_000 ? S : newState();
      await scan(s, client);
      const now = s.times.known.at(-1)[1];
      const all = rows(s, now);
      const want = [
        ...[...all].sort((a, b) => b.vol - a.vol).slice(0, 80),
        ...all.filter((r) => r.launchedAt).sort((a, b) => b.launchedAt - a.launchedAt).slice(0, 40),
      ].map((r) => r.token);
      await loadMeta(s, client, [...want, ...s.trades.slice(-60).map((t) => s.pools.get(t.pool).token)]);
      s.at = Date.now();
      S = s;
    })().finally(() => (running = null));
    // A failed refresh keeps the last good picture for two minutes.
    await running.catch((e) => {
      if (!S.at || Date.now() - S.at > 120_000) throw e;
      console.error("market refresh failed", e?.shortMessage || e?.message);
    });
  }
  return summarize(S, S.times.known.at(-1)[1], await usd());
}

// ---------- one coin ----------

// Name, ticker, logo and hook of an ETH-paired Pons coin.
export async function describe(address, { client = chain() } = {}) {
  const token = String(address).toLowerCase();
  const hook = await client.readContract({ address: PONS.factory, abi: FACTORY_ABI, functionName: "hookOf", args: [token] });
  if (hook.toLowerCase() === NATIVE) throw notFound("No Pons coin has this address.");
  const s = newState();
  const [rec] = await Promise.all([client.readContract({ address: hook, abi: HOOK_ABI, functionName: "launches", args: [poolIdOf(token, hook)] }), loadMeta(s, client, [token])]);
  if (!rec[0] || rec[3].toLowerCase() !== NATIVE) throw notFound("This coin is not paired with ETH.", 409);
  const { name, symbol, logo } = s.meta.get(token);
  return { token, hook, name, symbol, logo };
}

const BUCKETS = [60, 300, 900, 1800, 3600, 7200];

export function candles(trades, from, to, open) {
  const size = BUCKETS.find((b) => (to - from) / b <= 110) || BUCKETS.at(-1);
  const first = Math.floor(from / size) * size;
  const n = Math.floor((to - first) / size) + 1;
  const out = [];
  let last = open;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = first + i * size;
    const c = { t, o: last, h: last, l: last, c: last, vol: 0, n: 0 };
    while (k < trades.length && trades[k].t < t + size) {
      const x = trades[k++];
      c.c = x.price;
      c.h = Math.max(c.h, x.price);
      c.l = c.l ? Math.min(c.l, x.price) : x.price;
      c.vol += x.eth;
      c.n++;
    }
    last = c.c;
    out.push({ t, o: sig(c.o), h: sig(c.h), l: sig(c.l), c: sig(c.c), vol: sig(c.vol), n: c.n });
  }
  return { size, points: out };
}

// A query for one coin may cover ten million blocks (about 13 days), so older launches are
// looked for further and further back, up to about three months.
const WIDE = 9_999_999n;
async function findLaunch(client, token, head) {
  for (let to = head, i = 0; i < 7 && to > 0n; i++, to -= WIDE + 1n) {
    const found = await logs(client, { address: PONS.factory, event: EV.launched, args: { token } }, to > WIDE ? to - WIDE : 0n, to);
    if (found.length) return found[0];
  }
  return null;
}

const coinCache = new Map(); // token -> { at, value }
const notFound = (m, status = 404) => Object.assign(new Error(m), { status });

export async function coin(address, { client = chain(), usd = () => ethUsd() } = {}) {
  const token = String(address).toLowerCase();
  const hit = coinCache.get(token);
  if (hit && Date.now() - hit.at < REFRESH_MS) return { ...hit.value, ethUsd: await usd() };

  const hook = await client.readContract({ address: PONS.factory, abi: FACTORY_ABI, functionName: "hookOf", args: [token] }).catch(() => NATIVE);
  if (hook.toLowerCase() === NATIVE) throw notFound("No Pons coin has this address.");
  const pool = poolIdOf(token, hook);
  const s = newState();
  const [rec, tip] = await Promise.all([
    client.readContract({ address: hook, abi: HOOK_ABI, functionName: "launches", args: [pool] }),
    client.getBlock(),
    loadMeta(s, client, [token]),
  ]);
  if (!rec[0] || rec[3].toLowerCase() !== NATIVE) throw notFound("This coin is not paired with ETH, so the terminal can't price it.", 409);
  const head = tip.number;
  const now = Number(tip.timestamp);
  const launch = await findLaunch(client, token, head);
  const born = launch?.blockNumber ?? 0n;
  const week = head - BigInt(Math.round((7 * DAY) / SEC_PER_BLOCK));
  const from = born > week ? born : week;
  s.times.add(head, tip.timestamp);

  const [swaps, sweeps, pending, tax] = await Promise.all([
    logs(client, { address: PONS.poolManager, event: EV.swap, args: { id: pool } }, from, head),
    each(spans(born || head - WIDE, head, WIDE), ([a, b]) => logs(client, { address: hook, event: EV.swept, args: { poolId: pool } }, a, b)).then((x) => x.flat()),
    client.readContract({ address: hook, abi: HOOK_ABI, functionName: "pendingFees", args: [pool, NATIVE] }),
    client.readContract({ address: hook, abi: HOOK_ABI, functionName: "pendingCreatorTax", args: [pool, NATIVE] }),
    s.times.fill(client, from, head, Number(head - from) > 1_500_000 ? 260_000 : 64_000),
    born ? client.getBlock({ blockNumber: born }).then((b) => s.times.add(b.number, b.timestamp)) : null,
  ]);
  const trades = swaps.map((l) => toTrade(l, s.times)).sort((a, b) => a.block - b.block || a.i - b.i);
  const launchedAt = born ? s.times.at(born) : null;
  const open = launch && born >= from ? priceOfTick(launch.args.startTick) : trades[0]?.price || 0;
  const start = born >= from ? launchedAt : s.times.at(from);
  const day = trades.filter((t) => t.t >= now - DAY);
  // Same rule as the market table: from launch, or from the first trade of the last 24 hours.
  const before = launchedAt && launchedAt >= now - DAY ? open : day[0]?.price;
  const price = trades.at(-1)?.price ?? open;
  const m = s.meta.get(token);
  const share = Number(rec[7]) / 10_000;
  const value = {
    at: now,
    token,
    pool,
    name: m.name,
    symbol: m.symbol,
    description: m.description,
    logo: m.logo,
    supply: m.supply,
    launchedAt,
    launchTx: launch?.transactionHash || null,
    creator: rec[4].toLowerCase(),
    feeBps: Number(rec[9]),
    taxBps: Number(rec[6]),
    creatorShareBps: 10_000 - Number(rec[7]),
    price: sig(price),
    mcap: sig(price * m.supply),
    change: before ? sig(price / before - 1, 4) : 0,
    day: { vol: sig(day.reduce((a, t) => a + t.eth, 0)), trades: day.length, buys: day.filter((t) => t.buy).length },
    fees: {
      paid: sig(sweeps.reduce((a, l) => a + Number(l.args.creatorAmount) / E18, 0)),
      waiting: sig(rec[11] ? 0 : (Number(pending) * (1 - share) + Number(tax)) / E18),
      sweeps: sweeps.length,
    },
    chart: candles(trades, start, now, open),
    tape: trades.slice(-40).reverse().map((t) => ({ id: `${t.tx}:${t.i}`, t: t.t, buy: t.buy, eth: sig(t.eth), coins: sig(t.coins), price: sig(t.price), tx: t.tx })),
    tradeUrl: `${PONS.site}/launchpad/${token}`,
  };
  coinCache.set(token, { at: Date.now(), value });
  if (coinCache.size > 200) coinCache.delete(coinCache.keys().next().value);
  return { ...value, ethUsd: await usd() };
}

// The logo address a Pons coin carries, or null.
export async function logoOf(address, client = chain()) {
  const token = String(address).toLowerCase();
  const [hook, logo] = await Promise.all([
    client.readContract({ address: PONS.factory, abi: FACTORY_ABI, functionName: "hookOf", args: [token] }).catch(() => NATIVE),
    client.readContract({ address: token, abi: TOKEN_ABI, functionName: "logo" }).catch(() => ""),
  ]);
  return hook.toLowerCase() !== NATIVE && isLogo(logo) ? logo : null;
}

// Test hook: forget everything read so far, and read from `client` from now on.
export function resetMarket(client) {
  pc = client;
  S = newState();
  running = null;
  coinCache.clear();
}
