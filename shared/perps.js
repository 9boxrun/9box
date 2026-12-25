// The Mixed Nine: one box of $9BOX and eight perps on Lighter. Which markets, how large each
// position is, and how far prices may move before the account is liquidated. Used by the app,
// the API and the tests.
import { API } from "./lighter.js";

export const EIGHT = Object.freeze({ crypto: 3, stock: 3, macro: 2 });
export const TIMES = [1, 2, 3, 5]; // leverage on offer
export const STOPS = [0, 5, 10, 20]; // percent
export const SLIP = 0.01; // an entry fills within 1% of the price shown or not at all
export const EXIT_SLIP = 0.03; // closing matters more than the last percent
const KEEP = 0.97; // part of the margin that is put to work, the rest absorbs price moves while orders fill
const STOP_DAYS = 28; // Lighter keeps an order for 30 days at most
const RULES = Object.freeze({ vol: 500_000, times: 5 }); // to be picked: dollars a day, leverage the market allows

// The markets the app offers: name, group, and where the logo comes from.
const C = (name, logo) => [name, "crypto", `crypto/XTVC${logo}`];
const S = (name, logo) => [name, "stock", logo];
const M = (name, logo) => [name, "macro", logo];
export const MARKETS = Object.freeze({
  BTC: C("Bitcoin", "BTC"), ETH: C("Ethereum", "ETH"), HYPE: C("Hyperliquid", "HYPE"), SOL: C("Solana", "SOL"), XRP: C("XRP", "XRP"), ZEC: C("Zcash", "ZEC"),
  DOGE: C("Dogecoin", "DOGE"), "1000PEPE": C("1,000 Pepe", "PEPE"), LIT: C("Lighter", "LIT"), AAVE: C("Aave", "AAVE"), SUI: C("Sui", "SUI"), VVV: C("Venice", "VVV"),
  NEAR: C("NEAR", "NEAR"), UNI: C("Uniswap", "UNI"), TRX: C("TRON", "TRX"), LINK: C("Chainlink", "LINK"), BNB: C("BNB", "BNB"), ENA: C("Ethena", "ENA"),
  XMR: C("Monero", "XMR"), XPL: C("Plasma", "XPL"), ZRO: C("LayerZero", "ZRO"), PUMP: C("Pump.fun", "PUMP"), WLD: C("World", "WLD"),
  NVDA: S("Nvidia", "nvidia"), GOOGL: S("Alphabet", "alphabet"), AAPL: S("Apple", "apple"), META: S("Meta", "meta-platforms"), MSFT: S("Microsoft", "microsoft"), AMZN: S("Amazon", "amazon"),
  TSLA: S("Tesla", "tesla"), AMD: S("AMD", "advanced-micro-devices"), TSM: S("TSMC", "taiwan-semiconductor"), INTC: S("Intel", "intel"), MU: S("Micron", "micron-technology"),
  COIN: S("Coinbase", "coinbase"), CRCL: S("Circle", "circle"), PLTR: S("Palantir", "palantir"), ORCL: S("Oracle", "oracle"), SNDK: S("Sandisk", "sandisk"), CRWV: S("CoreWeave", "coreweave"),
  SMCI: S("Supermicro", "super-micro-computer"), IREN: S("IREN", "iris-energy"), BABA: S("Alibaba", "alibaba"), UBER: S("Uber", "uber"), MCD: S("McDonald's", "mcdonalds"), SOFI: S("SoFi", "sofi"),
  ASTS: S("AST SpaceMobile", "ast-spacemobile"), LUNR: S("Intuitive Machines", "intuitive-machines"), QBTS: S("D-Wave", "d-wave-quantum"), CLSK: S("CleanSpark", "cleanspark"),
  WULF: S("TeraWulf", "terawulf"), BE: S("Bloom Energy", "bloom-energy"), USAR: S("USA Rare Earth", "usa-rare-earth"), BMNR: S("BitMine", "bitmine-immersion-technologies"),
  SPY: M("S&P 500 fund", "spdr-sandp500-etf-tr"), QQQ: M("Nasdaq 100 fund", "invesco"), XAU: M("Gold", "metal/gold"), XAG: M("Silver", "metal/silver"), WTI: M("US crude oil", "crude-oil"),
  BRENTOIL: M("Brent crude oil", "crude-oil"), NATGAS: M("Natural gas", "natural-gas"), SLV: M("Silver fund", "ishares"), SOXL: M("Chip stocks fund, 3x", "direxion"),
});
export const GROUPS = Object.freeze({ crypto: "Crypto", stock: "Shares", macro: "Indexes, metals and energy" });

// ---------- reading the exchange ----------
const n = Number;
// Keeps what the app shows and needs to size an order.
export function trim(details, rates = []) {
  const funding = new Map(rates.filter((r) => r.exchange === "lighter").map((r) => [r.market_id, n(r.rate)]));
  return details
    .filter((d) => d.market_type === "perp" && d.status === "active" && !d.is_frozen && !d.market_config?.force_reduce_only && Object.hasOwn(MARKETS, d.symbol) && n(d.mark_price) > 0)
    .map((d) => ({
      id: d.market_id, symbol: d.symbol, name: MARKETS[d.symbol][0], group: MARKETS[d.symbol][1],
      mark: n(d.mark_price), change: n(d.daily_price_change) / 100, vol: n(d.daily_quote_token_volume), funding: funding.get(d.market_id) ?? null, // per 8 hours
      sizeDp: d.size_decimals, priceDp: d.price_decimals, minBase: n(d.min_base_amount), minUsd: n(d.min_quote_amount),
      margin: d.default_initial_margin_fraction, minMargin: d.min_initial_margin_fraction, keep: d.maintenance_margin_fraction, // of 10,000
    }))
    .sort((a, b) => b.vol - a.vol);
}
export const maxTimes = (m) => Math.floor(10_000 / m.minMargin);

export async function readMarkets(get = fetch) {
  const read = async (path) => {
    const r = await get(`${API}/api/v1/${path}`, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) throw new Error(`Lighter answered ${r.status}`);
    return r.json();
  };
  const [d, f] = await Promise.all([read("orderBookDetails"), read("funding-rates").catch(() => null)]);
  const markets = trim(d.order_book_details || [], f?.funding_rates);
  if (!markets.length) throw new Error("Lighter listed no markets");
  return { at: Math.floor(Date.now() / 1000), markets };
}

// The eight markets the boxes start with: the most traded of each group. Nothing is chosen by hand.
export function pickEight(markets) {
  const good = markets.filter((m) => m.vol >= RULES.vol && maxTimes(m) >= RULES.times);
  return Object.entries(EIGHT).flatMap(([group, k]) => good.filter((m) => m.group === group).slice(0, k)).map((m) => m.symbol);
}

// ---------- sizing ----------
const units = (v, dp) => Math.round(v * 10 ** dp);
const price = (m, v) => Math.max(1, units(v, m.priceDp));
// The smallest position a market takes, in dollars, with a little room for the price to move.
export const smallest = (m) => Math.max(m.minUsd, m.minBase * m.mark) * 1.03;

// Splits `usd` of margin over the boxes by weight. `boxes` is [{ market, weight, short }].
export function plan({ boxes, usd, times }) {
  const total = boxes.reduce((a, b) => a + b.weight, 0);
  return boxes.filter((b) => b.weight > 0).map((b) => {
    const m = b.market;
    const want = (usd * KEEP * times * b.weight) / total;
    const base = Math.floor((want / m.mark) * 10 ** m.sizeDp + 1e-6);
    const size = base / 10 ** m.sizeDp;
    return {
      market: m, short: !!b.short, base, size, usd: size * m.mark,
      worst: price(m, m.mark * (b.short ? 1 - SLIP : 1 + SLIP)),
      small: want < smallest(m), over: times > maxTimes(m),
    };
  });
}

// The margin, of 10,000, a market must be set to before a position with this leverage fits, or null
// when it already is. A setting the owner chose that allows more is left alone.
export const marginNeeded = (m, times, now = m.margin) => (now * times > 10_000 ? Math.floor(10_000 / times) : null);

// How far every price may move against the positions, all at once, before the account's value falls
// to Lighter's maintenance margin: 0.3 is 30%. `legs` is [{ usd, keep, short }].
export function room(value, legs) {
  const all = legs.reduce((a, l) => a + l.usd, 0);
  if (!all) return null;
  const need = legs.reduce((a, l) => a + (l.usd * l.keep) / 10_000, 0);
  // A short that goes wrong grows, and so does its requirement; a long shrinks.
  const tilt = legs.reduce((a, l) => a + ((l.short ? 1 : -1) * l.usd * l.keep) / 10_000, 0);
  return Math.max(0, (value - need) / (all + tilt));
}

// Dollars of funding a day at the current rates. Above zero the owner pays.
export const fundingDay = (legs) => legs.reduce((a, l) => a + (l.short ? -1 : 1) * l.usd * (l.funding || 0) * 3, 0);

// ---------- orders ----------
export const entry = (leg, id) => ({ market: leg.market.id, id, base: leg.base, price: leg.worst, sell: leg.short });
// `pos` is { market, short, size }. A close takes the whole position and can never open a new one.
export const exit = (pos, id) => ({ market: pos.market.id, id, base: units(pos.size, pos.market.sizeDp), price: price(pos.market, pos.market.mark * (pos.short ? 1 + EXIT_SLIP : 1 - EXIT_SLIP)), sell: !pos.short, reduce: true });
// Closes the position, whatever its size is by then, once the price has gone `pct` percent the wrong way.
export function stop(pos, pct, id, now = Date.now()) {
  const at = pos.entry * (pos.short ? 1 + pct / 100 : 1 - pct / 100);
  return { market: pos.market.id, id, base: 0, price: price(pos.market, at * (pos.short ? 1.05 : 0.95)), trigger: price(pos.market, at), sell: !pos.short, reduce: true, kind: 2, expiry: now + STOP_DAYS * 86_400_000 };
}
