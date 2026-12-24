// Deposit checks against real Robinhood Chain transactions.
// Needs RPC_URL (a reachable Robinhood Chain RPC); skipped otherwise.
// It picks a recent plain ETH transfer and treats its recipient as the treasury.
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

const RPC = process.env.CHAIN_TEST_RPC;
process.env.NINEBOX_MEMORY_DB = "1";
if (RPC) process.env.RPC_URL = RPC;

let tx, other;

describe("deposits on Robinhood Chain", { skip: !RPC && "set CHAIN_TEST_RPC to run" }, () => {
  before(async () => {
    const { createPublicClient, http } = await import("viem");
    const c = createPublicClient({ transport: http(RPC) });
    const head = await c.getBlockNumber();
    for (let b = head - 5n; b > head - 600n && !(tx && other); b--) {
      const blk = await c.getBlock({ blockNumber: b, includeTransactions: true });
      for (const t of blk.transactions) {
        if (!(t.value > 0n && t.to && t.input === "0x")) continue;
        if (!tx) tx = t;
        else if (t.to.toLowerCase() !== tx.to.toLowerCase()) other = t;
      }
    }
    assert.ok(tx && other, "found two recent transfers");
    process.env.TREASURY_ADDRESS = tx.to;
  });

  test("a real transfer to the treasury from the signed-in wallet is accepted", async () => {
    const { checkDeposit } = await import("../api/_lib/deposits.js");
    const dep = await checkDeposit(tx.hash, tx.from);
    assert.equal(dep.valueWei, tx.value);
  });

  test("the same transfer claimed by another wallet is refused", async () => {
    const { checkDeposit } = await import("../api/_lib/deposits.js");
    await assert.rejects(checkDeposit(tx.hash, "0x000000000000000000000000000000000000dEaD"), { status: 403 });
  });

  test("a transfer to someone else is refused", async () => {
    const { checkDeposit } = await import("../api/_lib/deposits.js");
    await assert.rejects(checkDeposit(other.hash, other.from), { status: 400 });
  });

  test("an unknown hash is reported as pending, not credited", async () => {
    const { checkDeposit } = await import("../api/_lib/deposits.js");
    await assert.rejects(checkDeposit("0x" + "12".repeat(32), tx.from), { status: 202, pending: true });
  });

  test("claim credits once at the ETH price, then refuses a repeat", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("coinbase.com")) return Response.json({ data: { amount: "3000.00" } });
      if (u.includes("kraken.com")) return Response.json({ result: { XETHZUSD: { c: ["3010.0"] } } });
      return realFetch(url, init);
    };
    try {
      const { store } = await import("../api/_lib/store.js");
      const getBalance = (a) => store().balance(a);
      const token = "f".repeat(64);
      await store().putSession(token, tx.from, 600);
      const { POST } = await import("../api/credits/claim.js");
      const call = () =>
        POST(
          new Request("https://9box.test/api/credits/claim", {
            method: "POST",
            headers: { origin: "https://9box.test", cookie: `nb_sess=${token}` },
            body: JSON.stringify({ txHash: tx.hash }),
          }),
        );
      const res = await call();
      const body = await res.json();
      assert.equal(res.status, 200, JSON.stringify(body));
      const expected = Number((tx.value * 3_000_000_000n) / 10n ** 18n);
      assert.equal(body.credited, expected);
      assert.equal(await getBalance(tx.from), expected);
      assert.equal((await call()).status, 409);
      assert.equal(await getBalance(tx.from), expected);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// Fee crediting against a real Pons pool: the scanner's total must match a direct query.
describe("Loop fee sync on Robinhood Chain", { skip: !RPC && "set CHAIN_TEST_RPC to run" }, () => {
  test("a busy Pons pool's swept creator fees are found and credited once", async () => {
    const { createPublicClient, http, parseAbiItem } = await import("viem");
    const c = createPublicClient({ transport: http(RPC) });
    const HOOK = "0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc";
    const event = parseAbiItem("event PoolFeesSwept(bytes32 indexed poolId, uint256 protocolAmount, uint256 buybackAmount, uint256 creatorAmount, uint256 tokensLocked)");
    const head = await c.getBlockNumber();
    // Find a pool that was swept recently, then count its creator fees directly.
    const recent = await c.getLogs({ address: HOOK, event, fromBlock: head - 400_000n, toBlock: head - 2n });
    assert.ok(recent.length, "found a recent sweep");
    const poolId = recent.at(-1).args.poolId;
    const start = head - 1_500_000n; // spans more than one scanner window
    const direct = await c.getLogs({ address: HOOK, event, args: { poolId }, fromBlock: start, toBlock: head - 2n });
    const expected = direct.reduce((s, l) => s + l.args.creatorAmount, 0n);

    const { store } = await import("../api/_lib/store.js");
    const { syncFees } = await import("../api/_lib/agents.js");
    const s = store();
    const id = "f".repeat(16);
    await s.createAgent({ id, owner: "0x" + "1".repeat(40), name: "Probe", symbol: "PRB", instructions: "probe agent", status: "confirmed" });
    await s.updateAgent(id, { poolId, hook: HOOK.toLowerCase(), block: Number(start), scannedBlock: Number(start) - 1 });
    let a = await syncFees(await s.agent(id), c, async () => 3000);
    // the head moved on during the scan: count only up to where the scanner stopped
    const upTo = BigInt(a.scannedBlock);
    const want = direct.filter((l) => l.blockNumber <= upTo).reduce((sum, l) => sum + l.args.creatorAmount, 0n);
    assert.ok(want > 0n && want <= expected);
    assert.equal(a.earnedWei, want.toString());
    // each sweep is credited on its own, rounded down to a micro-USD
    const credits = direct.filter((l) => l.blockNumber <= upTo && l.args.creatorAmount > 0n).reduce((sum, l) => sum + Number((l.args.creatorAmount * 3_000_000_000n) / 10n ** 18n), 0);
    assert.equal(a.balance, credits);
    await s.resetAgentClocks(id);
    await s.updateAgent(id, { scannedBlock: Number(start) - 1 }); // rescan the same blocks
    a = await syncFees(await s.agent(id), c, async () => 3000);
    assert.ok(BigInt(a.earnedWei) >= want, "nothing lost");
    const again = direct.filter((l) => l.blockNumber <= BigInt(a.scannedBlock)).reduce((sum, l) => sum + l.args.creatorAmount, 0n);
    assert.equal(a.earnedWei, again.toString(), "a rescan credits nothing twice");
  });
});

// The ETH-pair check against real Pons pools: one paired with ETH passes, one paired with another token is refused.
describe("Loop pool check on Robinhood Chain", { skip: !RPC && "set CHAIN_TEST_RPC to run" }, () => {
  test("only a real ETH-paired Pons pool gets its hook stored", async () => {
    const { createPublicClient, http, parseAbiItem } = await import("viem");
    const c = createPublicClient({ transport: http(RPC) });
    const PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
    const HOOK = "0xb496109611aafb4f4b3792fff19f7bc80e5d65cc";
    const ZERO = "0x0000000000000000000000000000000000000000";
    const init = parseAbiItem("event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)");
    const head = await c.getBlockNumber();
    const logs = (await c.getLogs({ address: PM, event: init, fromBlock: head - 900_000n, toBlock: head })).filter((l) => l.args.hooks.toLowerCase() === HOOK);
    const eth = logs.findLast((l) => l.args.currency0 === ZERO);
    const other = logs.findLast((l) => l.args.currency0 !== ZERO);
    assert.ok(eth && other, "found both kinds of pool");

    const { store } = await import("../api/_lib/store.js");
    const { checkPool, NOT_ETH_PAIR } = await import("../api/_lib/agents.js");
    const s = store();
    const make = async (id, log, token) => {
      await s.createAgent({ id, owner: "0x" + "5".repeat(40), name: "Probe", symbol: "PRB", instructions: "probe agent", status: "confirmed" });
      await s.updateAgent(id, { token: token.toLowerCase(), poolId: log.args.id.toLowerCase(), block: Number(log.blockNumber), scannedBlock: Number(log.blockNumber) - 1 });
      return s.agent(id);
    };
    const a = await make("a".repeat(15) + "1", eth, eth.args.currency1);
    assert.equal(await checkPool(a, c), true);
    assert.equal((await s.agent(a.id)).hook, HOOK);

    const b = await make("a".repeat(15) + "2", other, other.args.currency1);
    assert.equal(await checkPool(b, c), false);
    const bb = await s.agent(b.id);
    assert.equal(bb.hook, null);
    assert.equal(bb.error, NOT_ETH_PAIR);
  });
});

// The nine-coin buy, simulated on the real chain with the buyer's balance overridden. Nothing is signed or sent.
describe("Nine: one buy of ten coins on Robinhood Chain", { skip: !RPC && "set CHAIN_TEST_RPC to run" }, () => {
  const BUYER = "0x00000000000000000000000000000000000b0ce5";
  const PAID = 100_000_000_000_000_000n;
  const PURSE = 10n * PAID;
  const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
  let c, viem, basket, legs, out;

  before(async () => {
    viem = await import("viem");
    basket = await import("../shared/basket.js");
    const { nine, priceLegs } = await import("../api/_lib/nine.js");
    c = viem.createPublicClient({ transport: viem.http(RPC, { retryCount: 6, retryDelay: 400 }) });
    const { picks } = await nine({ usd: async () => 3000 });
    assert.equal(picks.length, 9, "nine coins pass the rules right now");
    // Any other traded coin can stand in for $9BOX here.
    const { market } = await import("../api/_lib/market.js");
    const { coins } = await market({ usd: async () => 3000 });
    const home = coins.find((x) => x.trades > 50 && !picks.some((p) => p.token === x.token));
    const { home: homeWei, parts } = basket.split(PAID, Array(9).fill(1));
    const want = [home, ...picks].map((x, i) => ({ token: x.token, wei: i ? parts[i - 1] : homeWei }));
    const priced = await priceLegs(want.map((w) => ({ token: w.token, amount: w.wei })));
    out = priced.map((q) => BigInt(q.out));
    legs = want.map((w, i) => ({ ...w, hook: priced[i].hook, min: basket.minOut(out[i], 1000) }));
  });

  const run = async (jumped) => {
    const [home, ...coins] = legs.map((l, i) => (i === jumped ? { ...l, min: l.min * 3n } : l));
    const tx = basket.buildBuy({ to: BUYER, home, coins, deadline: Math.floor(Date.now() / 1000) + 600 });
    const abi = viem.parseAbi(["function getEthBalance(address) view returns (uint256)"]);
    const bal = (a) => ({ from: BUYER, to: MULTICALL, abi, functionName: "getEthBalance", args: [a] });
    const [block] = await c.simulateBlocks({
      blocks: [{ stateOverrides: [{ address: BUYER, balance: PURSE }], calls: [{ from: BUYER, ...tx }, bal(BUYER), bal(tx.to)] }],
    });
    const [buy, purse, router] = block.calls;
    return { status: buy.status, got: basket.received(buy.logs || [], BUYER), spent: PURSE - purse.result, left: router.result };
  };

  test("all ten coins arrive and nothing stays in the router", async () => {
    const r = await run(-1);
    assert.equal(r.status, "success");
    assert.equal(r.got.size, 10);
    for (const l of legs) assert.ok(r.got.get(l.token.toLowerCase()) >= l.min, l.token);
    assert.equal(r.spent, PAID);
    assert.equal(r.left, 0n);
  });

  test("a pick past the limit is skipped and its ETH comes back", async () => {
    const r = await run(4);
    assert.equal(r.status, "success");
    assert.equal(r.got.size, 9);
    assert.ok(!r.got.has(legs[4].token.toLowerCase()));
    assert.equal(r.spent, PAID - legs[4].wei);
    assert.equal(r.left, 0n);
  });

  test("$9BOX past the limit stops the whole buy", async () => {
    const r = await run(0);
    assert.equal(r.status, "failure");
    assert.equal(r.got.size, 0);
    assert.equal(r.spent, 0n);
  });
});
