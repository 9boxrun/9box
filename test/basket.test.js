// The nine picks and the one-transaction buy: rules, ranking, splitting and encoding. Run: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeEventTopics, parseAbi, parseAbiParameters, parseEther, zeroAddress } from "viem";
import { HOLD, HOME_BPS, ROUTER, balanceOf, buildBuy, minOut, received, split } from "../shared/basket.js";
import { RULES, eligible, parseLegs, priceLegs, rank } from "../api/_lib/nine.js";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const HOOK = addr(0xbeef);
const NOW = 1_800_000_000;
const good = (n, over = {}) => ({ token: addr(n), symbol: `C${n}`, vol: 10 + n, trades: 200 + n, buys: 120, mcap: 9, change: 0.2, launchedAt: null, ...over });

describe("splitting a buy", () => {
  test("$9BOX always gets a tenth and nothing is lost to rounding", () => {
    for (const wei of [parseEther("0.1"), 10_000_000_000_000_007n, 999_999_999_999_999_999n]) {
      for (const w of [Array(9).fill(1), [0, 1, 5, 2, 0, 3, 1, 1, 4], [0, 0, 0, 0, 0, 0, 0, 0, 1]]) {
        const { home, parts } = split(wei, w);
        assert.equal(home, (wei * BigInt(HOME_BPS)) / 10_000n);
        assert.equal(parts.reduce((a, b) => a + b, home), wei);
        parts.forEach((p, i) => assert.equal(p > 0n, w[i] > 0));
      }
    }
  });
  test("equal weights give every coin a tenth", () => {
    const { home, parts } = split(parseEther("1"), Array(9).fill(1));
    assert.deepEqual(new Set([home, ...parts]), new Set([parseEther("0.1")]));
  });
  test("no coin picked is refused", () => assert.throws(() => split(1n, Array(9).fill(0)), /at least one/));
});

describe("the $9BOX floor", () => {
  const even = Array(9).fill(1);
  test("a buyer can raise the share, and the parts still add up", () => {
    const wei = 100_000_000_000_000_003n;
    const { home, parts } = split(wei, even, 2500);
    assert.equal(home, (wei * 2500n) / 10_000n);
    assert.equal(parts.reduce((a, b) => a + b, home), wei);
  });
  test("a share under 10% or over 50% is refused", () => {
    for (const bps of [0, 999, 5001, NaN]) assert.throws(() => split(1000n, even, bps), /10% to 50%/);
  });
  test("a transaction with less than 10% of $9BOX is never built", () => {
    const leg = (n, wei) => ({ token: addr(n), hook: HOOK, wei, min: 1n });
    const make = (home, rest) => buildBuy({ to: addr(9), home: leg(1, home), coins: [leg(2, rest)], deadline: 1 });
    assert.throws(() => make(99n, 901n), /at least 10%/);
    assert.throws(() => make(0n, 1000n), /at least 10%/);
    assert.equal(make(100n, 900n).value, 1000n);
  });
});

describe("holding $9BOX", () => {
  test("the bar is 100,000 coins of 18 decimals", () => assert.equal(HOLD, parseEther("100000")));
  test("a balance is read from the right coin for the right wallet", async () => {
    const calls = [];
    const provider = { request: async (r) => (calls.push(r), `0x${parseEther("99999.5").toString(16)}`) };
    const owner = "0xB53cB636243AAD194628B88Cfcd770fFBE0cEDd8";
    assert.ok((await balanceOf(provider, addr(7), owner)) < HOLD);
    assert.equal(calls[0].method, "eth_call");
    assert.equal(calls[0].params[0].to, addr(7));
    assert.equal(calls[0].params[0].data, `0x70a08231${"0".repeat(24)}${owner.slice(2).toLowerCase()}`);
  });
  test("$9BOX can be bought alone, to reach the bar", () => {
    const tx = buildBuy({ to: addr(9), home: { token: addr(1), hook: HOOK, wei: 500n, min: 7n }, coins: [], deadline: 1 });
    assert.equal(tx.value, 500n);
  });
});

describe("the transaction", () => {
  const buyer = addr(0xb0b);
  const leg = (n, wei, min) => ({ token: addr(n), hook: HOOK, wei, min });
  const tx = buildBuy({ to: buyer, home: leg(1, 100n, 95n), coins: [leg(2, 450n, 400n), leg(3, 0n, 0n), leg(4, 450n, 410n)], deadline: 123 });
  const { args } = decodeFunctionData({ abi: parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]), data: tx.data });
  const swapOf = (input) => {
    const [actions, params] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), input);
    assert.equal(actions, "0x060c0e");
    const [s] = decodeAbiParameters(parseAbiParameters("((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData)"), params[0]);
    return { s, take: decodeAbiParameters(parseAbiParameters("address, address, uint256"), params[2]) };
  };

  test("goes to the router with exactly the ETH it spends", () => {
    assert.equal(tx.to, ROUTER);
    assert.equal(tx.value, 1000n);
    assert.equal(args[2], 123n);
  });
  test("$9BOX must succeed, the others may be skipped, leftovers are swept to the buyer", () => {
    assert.equal(args[0], "0x10a1a104");
    const [token, to] = decodeAbiParameters(parseAbiParameters("address, address, uint256"), args[1].at(-1));
    assert.equal(token, zeroAddress);
    assert.equal(to.toLowerCase(), buyer);
  });
  test("every coin goes to the buyer with its own minimum", () => {
    const home = swapOf(args[1][0]);
    assert.equal(home.s.amountOutMinimum, 95n);
    for (const [i, n, wei, min] of [[1, 2, 450n, 400n], [2, 4, 450n, 410n]]) {
      const [cmd, inputs] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), args[1][i]);
      assert.equal(cmd, "0x10");
      const { s, take } = swapOf(inputs[0]);
      assert.equal(s.poolKey.currency1.toLowerCase(), addr(n));
      assert.equal(s.poolKey.hooks.toLowerCase(), HOOK);
      assert.deepEqual([s.amountIn, s.amountOutMinimum, s.zeroForOne], [wei, min, true]);
      assert.equal(take[0].toLowerCase(), addr(n));
      assert.equal(take[1].toLowerCase(), buyer);
    }
  });
  test("a coin without a minimum is refused", () => assert.throws(() => buildBuy({ to: buyer, home: leg(1, 1n, 0n), coins: [], deadline: 1 }), /no price/));
  test("the minimum follows the chosen limit", () => assert.equal(minOut(10_000n, 500), 9_500n));
  test("the receipt is read for what reached the buyer only", () => {
    const abi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
    const log = (n, to, v) => ({ address: addr(n), topics: encodeEventTopics({ abi, args: { from: HOOK, to } }), data: encodeAbiParameters([{ type: "uint256" }], [v]) });
    const got = received([log(2, buyer, 5n), log(2, HOOK, 9n), log(4, buyer, 7n), { address: HOOK, topics: ["0x" + "1".repeat(64)], data: "0x" }], buyer);
    assert.deepEqual([...got], [[addr(2), 5n], [addr(4), 7n]]);
  });
});

describe("the picks", () => {
  test("each rule leaves out the coin that breaks it", () => {
    const bad = {
      quiet: { trades: RULES.trades - 1 }, thin: { vol: 2.9 }, young: { launchedAt: NOW - 3600 }, tiny: { mcap: 1.7 },
      crashed: { change: -0.75 }, pumped: { change: 27.9 }, "no sells": { trades: 200, buys: 190 },
    };
    for (const [why, over] of Object.entries(bad)) assert.equal(eligible([good(1, over)], NOW).length, 0, why);
    assert.equal(eligible([good(1), good(2, { launchedAt: NOW - RULES.age })], NOW).length, 2);
  });
  test("a copy of a ticker never counts, even when the original fails", () => {
    const list = eligible([good(1, { symbol: "ORS", vol: 5 }), good(2, { symbol: "ors", vol: 50, change: -0.9 })], NOW);
    assert.equal(list.length, 0);
  });
  test("coins with a stake of ours come from a setting, in any case and spacing", async () => {
    const { leaveOut } = await import("../api/_lib/config.js");
    assert.deepEqual(leaveOut(), []);
    process.env.NINE_LEAVE_OUT = `${addr(1).toUpperCase().replace("0X", "0x")}, ${addr(2)},junk`;
    assert.deepEqual(leaveOut(), [addr(1), addr(2)]);
    assert.equal(eligible([good(1), good(2), good(3)], NOW, new Set(leaveOut())).length, 1);
    delete process.env.NINE_LEAVE_OUT;
  });
  test("coins to skip are left out", () => assert.equal(eligible([good(1)], NOW, new Set([addr(1)])).length, 0));
  test("ranks by the average place", () => {
    const r = rank([good(1, { vol: 5, trades: 500, cost: 0.03 }), good(2, { vol: 50, trades: 100, cost: 0.11 }), good(3, { vol: 20, trades: 300, cost: 0.05 })]);
    assert.deepEqual(r.map((c) => c.token), [addr(1), addr(3), addr(2)]);
    assert.deepEqual(r[0].places, [3, 1, 1]);
  });
});

describe("quotes", () => {
  test("legs are read strictly", () => {
    assert.equal(parseLegs(`${addr(1)}:5,${addr(2)}:6`).length, 2);
    for (const x of ["", null, "x:1", `${addr(1)}:0`, `${addr(1)}:1,${addr(1)}:2`, `${addr(1)}:${parseEther("6")}`, Array.from({ length: 11 }, (_, i) => `${addr(i + 1)}:1`).join()]) assert.equal(parseLegs(x), null, String(x));
  });
  test("says what comes out and how far the price moves", async () => {
    const client = { multicall: async ({ contracts }) => contracts.map(({ args: [p] }) => (p.poolKey.currency1 === addr(2) ? { error: new Error("no pool") } : { result: [p.exactAmount < 1000n ? p.exactAmount * 10n : p.exactAmount * 9n, 1n] })) };
    const [a, b] = await priceLegs([{ token: addr(1), amount: 100_000n }, { token: addr(2), amount: 100_000n }], { client, token: "" });
    assert.deepEqual([a.out, a.move], ["900000", 0.1]);
    assert.deepEqual([b.out, b.move], [null, null]);
  });
});
