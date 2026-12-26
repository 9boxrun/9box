// Duels: picking, starting, scoring and closing, with a stand-in chain. Run: npm test
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import sharp from "sharp";
import { concatHex, keccak256 } from "viem";
import { blockAt, closing, parsePicks, startDuel, withScores } from "../api/_lib/duel.js";
import { drawable, duelCard } from "../api/_lib/card.js";
import { eligible } from "../api/_lib/nine.js";
import { poolIdOf } from "../api/_lib/market.js";
import { resetStore, store } from "../api/_lib/store.js";
import { GET as open } from "../api/open.js";
import { LENGTH, ahead, isId, nameOf, points, postUrl, words } from "../shared/duel.js";
import { rude } from "../shared/names.js";

const ZERO = "0x" + "0".repeat(40);
const HOOK = "0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc";
const addr = (n) => "0x" + n.toString(16).padStart(40, "0");
const A = Array.from({ length: 9 }, (_, i) => addr(i + 1));
const B = Array.from({ length: 9 }, (_, i) => addr(i + 101));
const sqrt = (price) => BigInt(Math.floor(Math.sqrt(1 / price) * 2 ** 96));
const pad = (v) => `0x${v.toString(16).padStart(64, "0")}`;
const wallNow = () => Math.floor(Date.now() / 1000);

// A chain that makes 8 blocks a second. `swaps` are { token, t, price }, and each pool starts at `base`.
function fakeChain({ tip = wallNow(), swaps = [], base = 1e-8, names = {}, foreign = [] } = {}) {
  const c = { tip, swaps, names, foreign, logCalls: 0 };
  const T0 = tip - 400_000;
  const timeOf = (n) => T0 + Math.floor(Number(n) / 8);
  const blockOf = (t) => BigInt((t - T0) * 8);
  const priceAt = (pool, block) => {
    const done = c.swaps.filter((s) => poolIdOf(s.token, HOOK) === pool && blockOf(s.t) <= block);
    return done.length ? done.at(-1).price : base;
  };
  const tokens = [...A, ...B];
  const answer = ({ functionName: f, args = [], address }, block) => {
    if (f === "hookOf") return tokens.includes(args[0]) ? HOOK : ZERO;
    if (f === "name") return c.names[address] || `Coin ${Number(address)}`;
    if (f === "symbol") return `C${Number(address)}`;
    if (f === "logo") return "ipfs://" + "Q".repeat(46);
    if (f === "launches") return [true, false, args[0], c.foreign.some((t) => poolIdOf(t, HOOK) === args[0]) ? addr(7777) : ZERO, addr(1), addr(1), 0, 3000, 0, 100, 0, false, 0n];
    if (f === "extsload") {
      const pool = tokens.map((t) => poolIdOf(t, HOOK)).find((p) => c.slots.get(p) === args[0]);
      return pool ? pad(sqrt(priceAt(pool, block))) : pad(0n);
    }
    throw new Error(`unexpected ${f}`);
  };
  return Object.assign(c, {
    slots: new Map(),
    timeOf, blockOf,
    getBlockNumber: async () => blockOf(c.tip),
    getBlock: async ({ blockNumber } = {}) => ({ number: blockNumber ?? blockOf(c.tip), timestamp: BigInt(timeOf(blockNumber ?? blockOf(c.tip))) }),
    multicall: async ({ contracts, blockNumber }) => contracts.map((x) => ({ result: answer(x, blockNumber ?? blockOf(c.tip)) })),
    getLogs: async ({ args, fromBlock, toBlock }) => {
      c.logCalls++;
      assert.ok(toBlock - fromBlock < 100_000n, "one query stays under the RPC's limit");
      return c.swaps
        .map((s, i) => ({ s, i, block: blockOf(s.t), pool: poolIdOf(s.token, HOOK) }))
        .filter((x) => args.id.includes(x.pool) && x.block >= fromBlock && x.block <= toBlock)
        .map((x) => ({ args: { id: x.pool, sqrtPriceX96: sqrt(x.s.price) }, blockNumber: x.block, logIndex: x.i }));
    },
  });
}

// The storage slot of each pool, worked out here on its own: keccak256(pool . 6).
const withSlots = (c) => {
  for (const t of [...A, ...B]) c.slots.set(poolIdOf(t, HOOK), keccak256(concatHex([poolIdOf(t, HOOK), pad(6n)])));
  return c;
};
const rules = async () => ({ picks: B.map((token) => ({ token })) });

describe("duel", () => {
  let db;
  beforeEach(() => {
    process.env.NINEBOX_MEMORY_DB = "1";
    resetStore();
    db = store();
  });

  test("a side is nine different addresses", () => {
    assert.equal(parsePicks(A).length, 9);
    assert.equal(parsePicks(A.slice(1)), null);
    assert.equal(parsePicks([...A.slice(1), A[1]]), null);
    assert.equal(parsePicks([...A.slice(1), "0x12"]), null);
    assert.equal(parsePicks("x"), null);
  });

  test("both sides start at zero, from prices of one block, and move with their own coins", async () => {
    const c = withSlots(fakeChain());
    const id = await startDuel(db, { picks: A }, { client: c, rules });
    assert.ok(isId(id));
    const d = await db.duel(id);
    assert.equal(d.vs, null);
    assert.deepEqual(d.b.map((x) => x.token), B);
    let [v] = await withScores(db, [d], { client: c });
    assert.deepEqual(v.score, { a: 0, b: 0 });
    assert.equal(v.lead, null);
    c.swaps.push({ token: A[0], t: c.tip, price: 1.9e-8 }, { token: B[3], t: c.tip, price: 0.55e-8 });
    [v] = await withScores(db, [d], { client: c });
    assert.deepEqual(v.score, { a: 0.1, b: -0.05 });
    assert.equal(v.lead, "a");
    assert.equal(v.final, false);
    assert.ok(!("art" in v.a[0]) && !("pool" in v.a[0]), "only what the page shows is sent");
  });

  test("an answer runs against the other side's own nine, from its own start", async () => {
    const c = withSlots(fakeChain());
    const first = await startDuel(db, { picks: A }, { client: c, rules });
    c.swaps.push({ token: A[0], t: c.tip - 5, price: 5e-8 });
    const reply = await startDuel(db, { picks: B, vs: first }, { client: c });
    const [v] = await withScores(db, [await db.duel(reply)], { client: c });
    assert.equal(v.vs, first);
    assert.deepEqual(v.b.map((x) => x.token), A);
    assert.deepEqual(v.score, { a: 0, b: 0 });
  });

  test("the kept nine of the rules is used while it is fresh", async () => {
    await db.keep("nine", B);
    const id = await startDuel(db, { picks: A }, { client: withSlots(fakeChain()), rules: () => assert.fail("the day was read again") });
    assert.deepEqual((await db.duel(id)).b.map((x) => x.token), B);
  });

  test("a double tap makes one duel and counts once", async () => {
    const c = withSlots(fakeChain({ tip: Math.floor(wallNow() / 60) * 60 + 30 }));
    const [x, y] = [await startDuel(db, { picks: A }, { client: c, rules }), await startDuel(db, { picks: [...A].reverse() }, { client: c, rules })];
    assert.equal(x, y);
    assert.equal(await db.freeUsed(`duels:${new Date().toISOString().slice(0, 10)}`), 1);
  });

  test("what can't be a duel is refused, and gives its place back", async () => {
    const start = (body, chain = {}) => startDuel(db, body, { client: withSlots(fakeChain(chain)), rules });
    await assert.rejects(start({ picks: A.slice(1) }), /nine different/);
    await assert.rejects(start({ picks: B }), /same nine/);
    await assert.rejects(start({ picks: A, vs: "ffffffffffff" }), /does not exist/);
    await assert.rejects(start({ picks: A, vs: { $ne: 1 } }), /does not exist/);
    await assert.rejects(start({ picks: [...A.slice(1), addr(999)] }), /not a Pons coin/);
    await assert.rejects(start({ picks: A }, { foreign: [A[2]] }), /not paired with ETH/);
    await assert.rejects(start({ picks: A }, { names: { [A[4]]: "N1gga coin" } }), /not shown in duels/);
    await assert.rejects(startDuel(db, { picks: A }, { client: withSlots(fakeChain()), rules: async () => ({ picks: [{ token: B[0] }] }) }), /Fewer than nine/);
    assert.equal(await db.freeUsed(`duels:${new Date().toISOString().slice(0, 10)}`), 0);
  });

  test("the block of a moment is the last one not after it", async () => {
    const c = fakeChain();
    const sec = c.tip - 90_001;
    const n = await blockAt(c, sec, c.blockOf(c.tip - 200_000));
    assert.ok(c.timeOf(n) <= sec && c.timeOf(n + 1n) > sec);
    await assert.rejects(blockAt(c, c.tip + 5, 0n), /not been reached/);
  });

  test("the final score takes each coin's last trade before the end, and never moves again", async () => {
    const at = wallNow() - LENGTH - 500;
    const c = withSlots(fakeChain({ tip: at }));
    const id = await startDuel(db, { picks: A }, { client: c, rules });
    const { at: began } = await db.duel(id);
    c.swaps.push(
      { token: A[0], t: began + 60, price: 9e-8 },
      { token: A[0], t: began + 100, price: 1.9e-8 }, // the last one that counts
      { token: B[1], t: began + LENGTH - 1, price: 1.45e-8 },
      { token: B[1], t: began + LENGTH + 1, price: 8e-8 }, // too late
      { token: A[5], t: began + LENGTH + 30, price: 1e-9 }, // too late
    );
    c.tip = wallNow();
    let [v] = await withScores(db, [await db.duel(id)], { client: c });
    assert.equal(v.final, true);
    assert.deepEqual(v.score, { a: 0.1, b: 0.05 });
    assert.equal(v.lead, "a");
    assert.ok(c.timeOf(BigInt(v.endBlock)) === began + LENGTH);
    c.swaps.push({ token: A[1], t: c.tip, price: 1 });
    const calls = c.logCalls;
    [v] = await withScores(db, [await db.duel(id)], { client: c });
    assert.deepEqual(v.score, { a: 0.1, b: 0.05 });
    assert.equal(c.logCalls, calls, "a closed duel is not read again");
  });

  test("a list closes only a few finished duels at a time and leaves the rest out until then", async () => {
    const c = withSlots(fakeChain({ tip: wallNow() - LENGTH - 500 }));
    const ids = [];
    for (let i = 0; i < 3; i++) {
      c.tip += 61;
      ids.push(await startDuel(db, { picks: A }, { client: c, rules }));
    }
    c.tip = wallNow();
    assert.equal(new Set(ids).size, 3);
    assert.equal((await withScores(db, await db.duels(12), { client: c })).length, 2);
    assert.equal((await withScores(db, await db.duels(12), { client: c })).length, 3);
  });
});

describe("duel words and pictures", () => {
  const coins = (n, change) => Array.from({ length: 9 }, (_, i) => ({ token: addr(n + i), name: "x", symbol: i ? `C${i}` : "猫<b>", logo: false, change }));
  const d = (more) => ({ id: "35b2755f5096", vs: null, at: 1_798_242_766, ends: 1_798_242_766 + LENGTH, now: 1_798_250_000, final: false, a: coins(1, 0.02), b: coins(50, -0.01), score: { a: 0.02, b: -0.01 }, ...more });

  test("names come from the id alone", () => {
    assert.equal(nameOf("35b2755f5096"), nameOf("35b2755f5096"));
    assert.match(nameOf("35b2755f5096"), /^[A-Z][a-z]+ [A-Z][a-z]+$/);
    assert.equal(nameOf(null), "The Rules");
  });

  test("a lead counts only when people can see it", () => {
    assert.equal(ahead(0.0301, 0.0299), null);
    assert.equal(ahead(0.031, 0.03), "a");
    assert.equal(ahead(-0.02, 0.01), "b");
    assert.deepEqual([0.0311, -0.0004, -0.21, 12.5].map(points), ["+3.1%", "0.0%", "-21.0%", "+1250.0%"]);
  });

  test("the post says what is true at that moment and fits on X", () => {
    assert.match(words(d({ now: d().at + 10 })), /^My nine coins against the nine 9box\.run's rules picked/);
    assert.match(words(d()), /\+2\.0%, The Rules -1\.0%\. 22h to go/);
    assert.match(words(d({ final: true })), /My nine won/);
    assert.match(words(d({ final: true, score: { a: 0, b: 0 } })), /A draw/);
    for (const x of [d(), d({ now: d().at }), d({ final: true, vs: "ffffffffffff" })]) assert.ok(words(x).length < 240, words(x));
    const url = new URL(postUrl(d()));
    assert.equal(url.origin, "https://x.com");
    assert.match(url.href, /9box\.run%2Fd%2F35b2755f5096|x\.com%2F9boxrun%2Fstatus/);
  });

  test("letters the font lacks are left out of the picture", () => {
    assert.equal(drawable("猫 Cat \u202e"), "Cat");
    assert.equal(drawable("猫"), "");
  });

  test("the picture is 1200 by 630, with or without the score and the logos", async () => {
    const red = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#ff0000" } }).webp().toBuffer();
    for (const [duel, opt] of [[d(), {}], [d(), { live: true }], [d({ final: true }), { live: true }]]) {
      const image = await duelCard(duel, new Map([[addr(1), red]]), opt);
      const meta = await sharp(image).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height], ["jpeg", 1200, 630]);
      const px = await sharp(image).extract({ left: 140, top: 220, width: 1, height: 1 }).raw().toBuffer();
      assert.ok(px[0] > 230 && px[1] < 30, "the logo sits in the first place");
    }
  });

  test("the shared link names its picture, and an unknown one leads to the start", async () => {
    process.env.NINEBOX_MEMORY_DB = "1";
    resetStore();
    await store().addDuel({ id: "35b2755f5096", vs: null, at: 1, block: 1, a: coins(1), b: coins(50) });
    const res = await open(new Request("https://9box.run/api/open?id=35b2755f5096"));
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/9box\.run\/api\/card\?id=35b2755f5096">/);
    assert.match(html, /location\.replace\("\/app#duel=35b2755f5096"\)/);
    assert.ok(!html.includes("猫"), "coin names stay out of the link's text");
    const none = await open(new Request("https://9box.run/api/open?id=%22%3E%3Cscript%3E"));
    assert.equal(none.status, 404);
    assert.ok(!(await none.text()).includes('"><script>'));
  });
});

describe("names", () => {
  test("slurs are caught through look-alikes, and ordinary words are not", () => {
    for (const n of ["Niggasanta", "N1GGA", "f@ggot", "Hitler Inu", "KKK"]) assert.equal(rude(n), true, n);
    for (const n of ["raccoon", "Grape", "Spicy", "Torpedo", "Nigeria", "Pakistan", "SHAREHOLDER", "", null]) assert.equal(rude(n), false, String(n));
  });
  test("a coin named with a slur is never one of the nine", () => {
    const c = { token: addr(1), name: "Fine", symbol: "FINE", trades: 500, buys: 250, vol: 50, mcap: 50, change: 0.1, launchedAt: null };
    assert.equal(eligible([c, { ...c, token: addr(2), name: "N1gga", symbol: "OTHER" }], 1e9).length, 1);
  });
});
