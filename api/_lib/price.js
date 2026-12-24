// ETH/USD at the moment a deposit is credited. Two public sources; the lower wins.
let cache = { at: 0, usd: null };

async function coinbase(f) {
  const r = await f("https://api.coinbase.com/v2/prices/ETH-USD/spot", { signal: AbortSignal.timeout(5000) });
  return Number((await r.json())?.data?.amount);
}
async function kraken(f) {
  const r = await f("https://api.kraken.com/0/public/Ticker?pair=ETHUSD", { signal: AbortSignal.timeout(5000) });
  const res = (await r.json())?.result || {};
  return Number(Object.values(res)[0]?.c?.[0]);
}

export async function ethUsd(fetchImpl = fetch, { fresh = false } = {}) {
  if (!fresh && cache.usd && Date.now() - cache.at < 60_000) return cache.usd;
  const got = (await Promise.allSettled([coinbase(fetchImpl), kraken(fetchImpl)]))
    .map((s) => (s.status === "fulfilled" ? s.value : NaN))
    .filter((v) => Number.isFinite(v) && v > 100 && v < 1_000_000);
  if (!got.length) return null;
  const usd = Math.min(...got);
  cache = { at: Date.now(), usd };
  return usd;
}
