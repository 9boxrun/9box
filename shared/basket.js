// The one-transaction buy of nine Pons coins plus $9BOX. Used by the app, the API and the tests.
//
// It needs no contract of ours: the buyer's wallet calls the Uniswap Universal Router already on
// Robinhood Chain, sends ETH, and the router hands every coin straight to the buyer. Each of the
// nine sits in a sub plan that may fail on its own, so a coin whose price ran past the buyer's
// limit is skipped and its ETH comes back in the same transaction. $9BOX may not be skipped.
import { decodeEventLog, encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, zeroAddress } from "viem";
import { USDG } from "./lighter.js";

export const ROUTER = "0x8876789976dEcBfCbBbe364623C63652db8C0904";
export const QUOTER = "0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94";
export const HOME_BPS = 1000; // $9BOX: at least 10% of every buy
export const HOME_MAX_BPS = 5000; // the buyer may raise it to half
export const PICKS = 9;
export const HOLD = 100_000n * 10n ** 18n; // $9BOX a wallet must hold to buy the nine here
export const MIN_WEI = 10_000_000_000_000_000n; // 0.01 ETH in all
export const MAX_WEI = 5_000_000_000_000_000_000n;

const V4_SWAP = "10";
const SWEEP = "04";
const SUB_PLAN_MAY_FAIL = "a1"; // EXECUTE_SUB_PLAN with the allow-revert flag
const ACTIONS = "0x060c0e"; // SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE

const ROUTER_ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const SWAP = parseAbiParameters("((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData)");
const PAIR = parseAbiParameters("bytes, bytes[]");
const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);

// Pons coins sit in pools with the Pons hook. USDG, the dollar on Robinhood Chain, has a plain 0.01% pool.
export const poolKey = (token, hook) =>
  token.toLowerCase() === USDG.toLowerCase()
    ? { currency0: zeroAddress, currency1: USDG, fee: 100, tickSpacing: 1, hooks: zeroAddress }
    : { currency0: zeroAddress, currency1: token, fee: 0, tickSpacing: 200, hooks: hook };

// Splits `wei`: $9BOX gets its share, 10% unless the buyer raises it, and the nine share the
// rest by the buyer's weights. A share under 10% is refused. Rounding
// crumbs go to the first coin that is bought, so the parts always add up to the whole.
export function split(wei, weights, homeBps = HOME_BPS) {
  if (!(homeBps >= HOME_BPS && homeBps <= HOME_MAX_BPS)) throw new Error("The $9BOX share runs from 10% to 50%.");
  const total = weights.reduce((a, w) => a + w, 0);
  if (!total) throw new Error("Pick at least one coin.");
  const home = (wei * BigInt(homeBps)) / 10_000n;
  const rest = wei - home;
  const parts = weights.map((w) => (rest * BigInt(w)) / BigInt(total));
  parts[weights.findIndex((w) => w > 0)] += rest - parts.reduce((a, b) => a + b, 0n);
  return { home, parts };
}

export const minOut = (out, slipBps) => (out * BigInt(10_000 - slipBps)) / 10_000n;

const swap = ({ token, hook, wei, min }, to) =>
  encodeAbiParameters(PAIR, [
    ACTIONS,
    [
      encodeAbiParameters(SWAP, [{ poolKey: poolKey(token, hook), zeroForOne: true, amountIn: wei, amountOutMinimum: min, minHopPriceX36: 0n, hookData: "0x" }]),
      encodeAbiParameters(parseAbiParameters("address, uint256"), [zeroAddress, wei]),
      encodeAbiParameters(parseAbiParameters("address, address, uint256"), [token, to, 0n]), // 0 takes everything owed
    ],
  ]);

// `home`, `must` and `coins` hold { token, hook, wei, min }. Only `coins` may be skipped: if $9BOX or
// one of `must` misses its minimum, the whole transaction fails. Returns what the wallet is asked to send.
export function buildBuy({ to, home, must = [], coins = [], deadline }) {
  const legs = coins.filter((c) => c.wei > 0n);
  const firm = [home, ...must];
  for (const c of [...firm, ...legs]) if (!(c.min > 0n)) throw new Error("A coin has no price right now. Refresh the quote.");
  const value = [...firm, ...legs].reduce((a, c) => a + c.wei, 0n);
  if (home.wei < (value * BigInt(HOME_BPS)) / 10_000n) throw new Error("$9BOX takes at least 10% of a buy.");
  const commands = `0x${V4_SWAP.repeat(firm.length)}${SUB_PLAN_MAY_FAIL.repeat(legs.length)}${SWEEP}`;
  const inputs = [
    ...firm.map((c) => swap(c, to)),
    ...legs.map((c) => encodeAbiParameters(PAIR, [`0x${V4_SWAP}`, [swap(c, to)]])),
    encodeAbiParameters(parseAbiParameters("address, address, uint256"), [zeroAddress, to, 0n]),
  ];
  return {
    to: ROUTER,
    value,
    data: encodeFunctionData({ abi: ROUTER_ABI, args: [commands, inputs, BigInt(deadline)] }),
  };
}

// Reads a wallet's balance of a coin through any wallet provider.
export async function balanceOf(provider, token, owner) {
  const data = `0x70a08231${owner.slice(2).toLowerCase().padStart(64, "0")}`;
  return BigInt((await provider.request({ method: "eth_call", params: [{ to: token, data }, "latest"] })) || 0);
}

// What a finished buy really delivered, from its receipt: token (lower case) -> amount.
export function received(logs, to) {
  const got = new Map();
  for (const l of logs) {
    try {
      const { args } = decodeEventLog({ abi: TRANSFER, data: l.data, topics: l.topics });
      if (args.to.toLowerCase() !== to.toLowerCase()) continue;
      const t = l.address.toLowerCase();
      got.set(t, (got.get(t) || 0n) + args.value);
    } catch {} // some other event
  }
  return got;
}
