// The Mixed Nine: signing for Lighter, picking markets, sizing, risk and the orders that go out. Run: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bytesToHex, decodeAbiParameters, decodeFunctionData, parseAbi, parseAbiParameters, parseEther, recoverMessageAddress, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROUTER, buildBuy } from "../shared/basket.js";
import { CHAIN, TX, USDG, hashTx, keyAddress, keyMessage, leverage, newKey, order, publicKey, registerKey, signTx, withdraw } from "../shared/lighter.js";
import { EIGHT, MARKETS, entry, exit, fundingDay, marginNeeded, maxTimes, pickEight, plan, readMarkets, room, smallest, stop, trim } from "../shared/perps.js";
import { GET as logoApi } from "../api/logo.js";

const hex = (bytes) => bytesToHex(bytes).slice(2);

describe("signing", () => {
  // Real transactions of the exchange, as its public API shows them.
  test("an order hashes to what Lighter lists it under", () => {
    const t = { AccountIndex: 10212, ApiKeyIndex: 4, MarketIndex: 1, ClientOrderIndex: 687672462, BaseAmount: 201, Price: 500434, IsAsk: 0, Type: 1, TimeInForce: 0, ReduceOnly: 1, TriggerPrice: 0, OrderExpiry: 0, ExpiredAt: 1798132084838, Nonce: 42548 };
    assert.equal(hex(hashTx(TX.order, t)), "a2b628ffbe336e7b8bcbff62e317a1618f1cd37e0827d996c1bb51f40a875b424f77406057064ed3");
  });
  test("a leverage change does too", () => {
    const t = { AccountIndex: 10212, ApiKeyIndex: 4, MarketIndex: 1, InitialMarginFraction: 200, MarginMode: 0, ExpiredAt: 1798060171426, Nonce: 42498 };
    assert.equal(hex(hashTx(TX.leverage, t)), "797cfbcdf8d9b4afddde5da7c9acd6b3627ded881b11cf42ff9c6c958ee9975adc4e6e57f391a9e6");
  });
  test("so does a payout", () => {
    const t = { FromAccountIndex: 30000, ApiKeyIndex: 4, AssetIndex: 3, RouteType: 0, Amount: 6797784, ExpiredAt: 1791009617573, Nonce: 104 };
    assert.equal(hex(hashTx(TX.withdraw, t)), "6bb03a7ea495bd4ec2f654adbeba98f7daace64c9233fa681e8585b1526086162ee940ad25b5f0e8");
  });
  test("a key gets the address Lighter's own signer gives it", () => {
    assert.equal(keyAddress(`0x${"1".padStart(64, "0")}`), "0xc928584a7e3c2efba96cc128d0e86e28f6e35ca2");
  });
  test("a signature is 64 bytes and belongs to the key", async () => {
    const secret = newKey();
    const tx = await signTx(secret, TX.order, order({ account: 7, slot: 99 }, { market: 1, id: 5, base: 10, price: 20, sell: true }), { nonce: 3, now: 1_800_000_000_000 });
    const sig = Uint8Array.from(atob(tx.info.Sig), (c) => c.charCodeAt(0));
    assert.equal(sig.length, 64);
    assert.equal(tx.info.Nonce, 3);
    assert.equal(tx.info.ExpiredAt, 1_800_000_599_000);
    const mine = privateKeyToAccount(secret).address;
    const who = await Promise.all([27, 28].map((v) => recoverMessageAddress({ message: { raw: `0x${tx.hash}` }, signature: `${bytesToHex(sig)}${v.toString(16)}` }).catch(() => null)));
    assert.ok(who.includes(mine));
  });
  test("the key message names the key, the account and this exchange", async () => {
    const secret = `0x${"1".padStart(64, "0")}`;
    const tx = await registerKey(secret, { account: 50_000, slot: 99 }, 0, 1_800_000_000_000);
    assert.equal(tx.type, 54);
    assert.deepEqual(tx.info.PubKey, [...publicKey(secret)]);
    assert.equal(keyMessage(tx.info), [
      "Register Lighter Account", "",
      "pubkey: 0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
      "nonce: 0x0000000000000000", "account index: 0x000000000000c350", "api key index: 0x0000000000000063",
      `expired at: 0x${(1_800_000_599_000).toString(16).padStart(16, "0")}`, `chainId: 0x${CHAIN.toString(16).padStart(16, "0")}`,
    ].join("\n"));
  });
  test("a payout names no recipient, so it can only go to the owner", () => {
    assert.deepEqual(withdraw({ account: 1, slot: 99 }, 5), { FromAccountIndex: 1, ApiKeyIndex: 99, AssetIndex: 3, RouteType: 0, Amount: 5 });
  });
});

const raw = (symbol, over = {}) => ({
  market_type: "perp", status: "active", is_frozen: false, market_config: { force_reduce_only: false }, symbol, market_id: symbol.length * 7, mark_price: "100", daily_price_change: "2.5", daily_quote_token_volume: "1000000",
  size_decimals: 3, price_decimals: 2, min_base_amount: "0.01", min_quote_amount: "10", default_initial_margin_fraction: 5000, min_initial_margin_fraction: 500, maintenance_margin_fraction: 300, ...over,
});
const mk = (symbol, over = {}) => trim([raw(symbol, over)])[0];

describe("markets", () => {
  test("only live perps with a name and a logo are kept, the most traded first", () => {
    const list = trim([raw("ETH"), raw("BTC", { daily_quote_token_volume: "9000000" }), raw("NOPE"), raw("SOL", { status: "inactive" }), raw("XRP", { is_frozen: true }), raw("NVDA", { market_config: { force_reduce_only: true } }), raw("AAPL", { market_type: "spot" }), raw("SPY", { mark_price: "0" })]);
    assert.deepEqual(list.map((m) => m.symbol), ["BTC", "ETH"]);
    assert.equal(list[0].change, 0.025);
  });
  test("funding is read from Lighter's own rate, not from another exchange", () => {
    const [m] = trim([raw("BTC", { market_id: 1 })], [{ exchange: "binance", market_id: 1, rate: 9 }, { exchange: "lighter", market_id: 1, rate: 0.0001 }]);
    assert.equal(m.funding, 0.0001);
  });
  test("the eight are the most traded of each group, thin or low leverage markets left out", () => {
    const vol = { BTC: 9, ETH: 8, SOL: 7, HYPE: 6, NVDA: 5, AAPL: 4, TSLA: 3, META: 2, SPY: 8, XAU: 7, QQQ: 6 };
    const list = Object.entries(vol).map(([s, v]) => raw(s, { daily_quote_token_volume: String(v * 1e6) }));
    list.push(raw("GOOGL", { daily_quote_token_volume: "99000000", min_initial_margin_fraction: 5000 }), raw("AMZN", { daily_quote_token_volume: "1000" }));
    assert.deepEqual(pickEight(trim(list)), ["BTC", "ETH", "SOL", "NVDA", "AAPL", "TSLA", "SPY", "XAU"]);
    assert.equal(Object.values(EIGHT).reduce((a, b) => a + b), 8);
  });
  test("an exchange that fails or lists nothing is an error, and missing funding is not", async () => {
    const answer = (d, f) => (u) => Promise.resolve(/funding/.test(u) ? f : d);
    const ok = (body) => ({ ok: true, json: async () => body });
    await assert.rejects(readMarkets(answer({ ok: false, status: 403 }, ok({}))), /403/);
    await assert.rejects(readMarkets(answer(ok({ order_book_details: [] }), ok({}))), /no markets/);
    const d = await readMarkets(answer(ok({ order_book_details: [raw("BTC")] }), { ok: false, status: 500 }));
    assert.equal(d.markets[0].funding, null);
  });
  test("every market says what it is and where its logo comes from", async () => {
    for (const [symbol, [name, group, path]] of Object.entries(MARKETS)) {
      assert.ok(name && Object.hasOwn(EIGHT, group), symbol);
      assert.match(path, /^[A-Za-z0-9/-]+$/, symbol);
    }
    assert.equal((await logoApi(new Request("https://9box.run/api/logo?market=constructor"))).status, 404);
  });
});

describe("sizing", () => {
  const eight = ["BTC", "ETH", "SOL", "NVDA", "AAPL", "TSLA", "SPY", "XAU"].map((s) => mk(s));
  test("positions never add up to more than the margin times the leverage", () => {
    for (const weights of [Array(8).fill(1), [5, 0, 1, 2, 3, 0, 1, 1]]) {
      for (const times of [1, 2, 3, 5]) {
        const legs = plan({ boxes: eight.map((market, i) => ({ market, weight: weights[i], short: i % 2 === 1 })), usd: 400, times });
        assert.equal(legs.length, weights.filter(Boolean).length);
        assert.ok(legs.reduce((a, l) => a + l.usd, 0) <= 400 * times * 0.97 + 1e-9);
      }
    }
  });
  test("the worst price is 1% against the buyer or the seller", () => {
    const [long, short] = plan({ boxes: [{ market: eight[0], weight: 1, short: false }, { market: eight[1], weight: 1, short: true }], usd: 100, times: 1 });
    assert.equal(long.worst, 10_100);
    assert.equal(short.worst, 9_900);
  });
  test("a position under the exchange's minimum, or over its leverage, is marked", () => {
    const [l] = plan({ boxes: [{ market: eight[0], weight: 1 }], usd: 5, times: 2 });
    assert.ok(l.small);
    assert.equal(smallest(mk("BTC", { min_base_amount: "1" })), 103);
    assert.ok(plan({ boxes: [{ market: mk("BTC", { min_initial_margin_fraction: 5000 }), weight: 1 }], usd: 500, times: 3 })[0].over);
    assert.equal(maxTimes(eight[0]), 20);
  });
  test("the margin setting is only changed when the position would not fit", () => {
    assert.equal(marginNeeded(eight[0], 1), null);
    assert.equal(marginNeeded(eight[0], 2), null);
    assert.equal(marginNeeded(eight[0], 3), 3333);
    assert.equal(marginNeeded(eight[0], 5, 1000), null);
  });
});

describe("risk", () => {
  const worth = (value, legs, x) => value - legs.reduce((a, l) => a + l.usd * x, 0);
  const needs = (legs, x) => legs.reduce((a, l) => a + (l.usd * (1 + (l.short ? x : -x)) * l.keep) / 10_000, 0);
  test("at the distance shown the account is worth exactly what Lighter asks for", () => {
    for (const legs of [[{ usd: 200, keep: 300 }], [{ usd: 200, keep: 300, short: true }], [{ usd: 100, keep: 120 }, { usd: 300, keep: 600, short: true }]]) {
      const x = room(100, legs);
      assert.ok(Math.abs(worth(100, legs, x) - needs(legs, x)) < 1e-9);
    }
  });
  test("more leverage leaves less room, and an account already under water has none", () => {
    const at = (usd) => room(100, [{ usd, keep: 300 }]);
    assert.ok(at(100) > at(200) && at(200) > at(500));
    assert.equal(room(1, [{ usd: 500, keep: 300 }]), 0);
    assert.equal(room(100, []), null);
  });
  test("longs pay a positive rate and shorts receive it, three times a day", () => {
    assert.ok(Math.abs(fundingDay([{ usd: 1000, funding: 0.0001 }]) - 0.3) < 1e-12);
    assert.equal(fundingDay([{ usd: 1000, funding: 0.0001 }, { usd: 1000, funding: 0.0001, short: true }]), 0);
  });
});

describe("orders", () => {
  const market = mk("BTC");
  test("an entry is a market order that never rests in the book", () => {
    const [leg] = plan({ boxes: [{ market, weight: 1, short: true }], usd: 100, times: 2 });
    const o = order({ account: 1, slot: 99 }, entry(leg, 42));
    assert.deepEqual([o.Type, o.TimeInForce, o.OrderExpiry, o.ReduceOnly, o.IsAsk, o.BaseAmount, o.Price, o.ClientOrderIndex], [1, 0, 0, 0, 1, 1940, 9900, 42]);
  });
  test("a close takes the whole position and can only shrink it", () => {
    const long = order({ account: 1, slot: 99 }, exit({ market, size: 1.234, short: false }, 1));
    assert.deepEqual([long.IsAsk, long.ReduceOnly, long.BaseAmount, long.Price], [1, 1, 1234, 9700]);
    const short = order({ account: 1, slot: 99 }, exit({ market, size: 1.234, short: true }, 1));
    assert.deepEqual([short.IsAsk, short.ReduceOnly, short.Price], [0, 1, 10300]);
  });
  test("a stop sits on the losing side, only closes, and expires within Lighter's 30 days", () => {
    const now = 1_800_000_000_000;
    const long = order({ account: 1, slot: 99 }, stop({ market, entry: 200, short: false }, 10, 1, now));
    assert.deepEqual([long.Type, long.IsAsk, long.ReduceOnly, long.BaseAmount, long.TriggerPrice, long.Price], [2, 1, 1, 0, 18_000, 17_100]);
    const short = order({ account: 1, slot: 99 }, stop({ market, entry: 200, short: true }, 10, 1, now));
    assert.deepEqual([short.IsAsk, short.TriggerPrice, short.Price], [0, 22_000, 23_100]);
    assert.ok(long.OrderExpiry > now && long.OrderExpiry < now + 30 * 86_400_000);
  });
  test("order ids made from the clock fit the exchange's 48 bits", () => assert.ok(Date.UTC(2090, 0) * 64 + 63 < 2 ** 48));
  test("a leverage change keeps the shared margin", () => assert.equal(leverage({ account: 1, slot: 99 }, { market: 1, fraction: 3333 }).MarginMode, 0));
});

describe("paying with ETH", () => {
  const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
  const home = { token: addr(9), hook: addr(0xbeef), wei: parseEther("0.01"), min: 1n };
  const dollars = { token: USDG, wei: parseEther("0.09"), min: 5n };
  test("$9BOX and USDG are bought in one transaction and neither may be skipped", () => {
    const tx = buildBuy({ to: addr(1), home, must: [dollars], deadline: 1 });
    assert.equal(tx.to, ROUTER);
    assert.equal(tx.value, parseEther("0.1"));
    const { args } = decodeFunctionData({ abi: parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]), data: tx.data });
    assert.equal(args[0], "0x101004");
    const [, parts] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), args[1][1]);
    const [s] = decodeAbiParameters(parseAbiParameters("((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData)"), parts[0]);
    assert.deepEqual([s.poolKey.currency1, s.poolKey.fee, s.poolKey.tickSpacing, s.poolKey.hooks], [USDG, 100, 1, zeroAddress]);
    assert.deepEqual([s.amountIn, s.amountOutMinimum], [parseEther("0.09"), 5n]);
  });
  test("a missing dollar price or a smaller $9BOX share is refused", () => {
    assert.throws(() => buildBuy({ to: addr(1), home, must: [{ ...dollars, min: 0n }], deadline: 1 }), /no price/);
    assert.throws(() => buildBuy({ to: addr(1), home, must: [{ ...dollars, wei: parseEther("0.2") }], deadline: 1 }), /10%/);
  });
});
