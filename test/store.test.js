// The storage contract, run on the in-memory store and, when STORE_TEST_DATABASE_URL is set,
// on a real Postgres in tables prefixed nbtest_ that are dropped afterwards.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

const PG = process.env.STORE_TEST_DATABASE_URL;

async function freshStore(kind) {
  const mod = await import(`../api/_lib/store.js?kind=${kind}`);
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  if (kind === "postgres") {
    process.env.DATABASE_URL = PG;
    process.env.NINEBOX_TABLE_PREFIX = "nbtest_";
    delete process.env.NINEBOX_MEMORY_DB;
  } else {
    process.env.NINEBOX_MEMORY_DB = "1";
  }
  mod.resetStore();
  return mod.store();
}

for (const kind of ["memory", "postgres"]) {
  describe(`store: ${kind}`, { skip: kind === "postgres" && !PG && "set STORE_TEST_DATABASE_URL to run" }, () => {
    let s;
    const A = "0xAbC0000000000000000000000000000000000001";
    const B = "0xabc0000000000000000000000000000000000002";

    after(async () => {
      if (kind === "postgres" && s) await s.dropTestTables();
    });

    test("opens", async () => {
      s = await freshStore(kind);
      assert.equal(s.kind, kind);
    });

    test("a nonce is taken once, and only if issued", async () => {
      await s.putNonce("n1", 600);
      assert.equal(await s.takeNonce("n1"), true);
      assert.equal(await s.takeNonce("n1"), false);
      assert.equal(await s.takeNonce("never"), false);
    });

    test("an expired nonce is refused", async () => {
      await s.putNonce("n2", -1);
      assert.equal(await s.takeNonce("n2"), false);
    });

    test("sessions resolve, expire and drop", async () => {
      await s.putSession("t".repeat(64), A, 600);
      assert.equal(await s.sessionAddress("t".repeat(64)), A);
      await s.dropSession("t".repeat(64));
      assert.equal(await s.sessionAddress("t".repeat(64)), null);
      await s.putSession("u".repeat(64), A, -1);
      assert.equal(await s.sessionAddress("u".repeat(64)), null);
    });

    test("free uses stop at the limit, even in parallel, and can be given back", async () => {
      assert.equal(await s.freeUsed(A), 0);
      assert.equal(await s.takeFree(A, 0), false);
      const got = await Promise.all([...Array(8)].map(() => s.takeFree(A, 3)));
      assert.equal(got.filter(Boolean).length, 3);
      assert.equal(await s.freeUsed(A.toLowerCase()), 3);
      await s.giveFree(A);
      assert.equal(await s.freeUsed(A), 2);
      assert.equal(await s.takeFree(A, 3), true);
      assert.equal(await s.takeFree(A, 3), false);
      await s.giveFree(B);
      assert.equal(await s.freeUsed(B), 0);
    });

    test("usage adds up per day, for a payer and for an agent", async () => {
      await s.addUsage({ key: A, micro: 120 });
      await s.addUsage({ key: A.toLowerCase(), micro: 30 });
      await s.addUsage({ key: A, agent: "f".repeat(16), micro: 50 });
      await s.addUsage({ key: `agent:${"f".repeat(16)}`, agent: "f".repeat(16), micro: 7 });
      const day = new Date().toISOString().slice(0, 10);
      assert.deepEqual(await s.usage({ key: A }, 14), [{ day, replies: 3, micro: 200 }]);
      assert.deepEqual(await s.usage({ agent: "f".repeat(16) }, 14), [{ day, replies: 2, micro: 57 }]);
      assert.deepEqual(await s.usage({ key: B }, 14), []);
    });

    test("an agent's fee credits come newest first, with their transaction", async () => {
      const id = "9".repeat(16);
      await s.createAgent({ id, owner: B, name: "Fee List", symbol: "FL", instructions: "lists its fees", status: "failed" });
      const tx = (c) => "0x" + c.repeat(64);
      await s.creditAgentFee({ id: `${tx("a")}:1`, agentId: id, wei: "1000", ethUsd: 2000, credit: 5, block: 10 });
      await s.creditAgentFee({ id: `${tx("b")}:4`, agentId: id, wei: "3000", ethUsd: 2000, credit: 9, block: 20 });
      const list = await s.agentFees(id, 10);
      assert.deepEqual(list.map(({ tx, wei, credit }) => ({ tx, wei, credit })), [{ tx: tx("b"), wei: "3000", credit: 9 }, { tx: tx("a"), wei: "1000", credit: 5 }]);
      assert.ok(Math.abs(list[0].at - Date.now()) < 120_000);
      assert.equal((await s.agentFees(id, 1)).length, 1);
      await s.adjust(`agent:${id}`, -14);
    });

    test("balances: reserve only what is there, adjust either way", async () => {
      assert.equal(await s.balance(A), 0);
      assert.equal(await s.adjust(A, 1000), 1000);
      assert.equal(await s.balance(A.toLowerCase()), 1000);
      assert.deepEqual(await s.reserve(A, 1500), { ok: false, balance: 1000 });
      assert.deepEqual(await s.reserve(A, 400), { ok: true, balance: 600 });
      assert.equal(await s.adjust(A, 150), 750);
      assert.deepEqual(await s.reserve(B, 1), { ok: false, balance: 0 });
    });

    test("parallel reserves never overdraw", async () => {
      await s.adjust(B, 500);
      const results = await Promise.all(Array.from({ length: 8 }, () => s.reserve(B, 100)));
      assert.equal(results.filter((r) => r.ok).length, 5);
      assert.equal(await s.balance(B), 0);
    });

    test("a deposit credits once", async () => {
      const d = { hash: "0x" + "ab".repeat(32), address: A, wei: "2000000000000000", ethUsd: 3000.5, credit: 6_001_000, block: 144157639 };
      assert.equal(await s.depositExists(d.hash), false);
      const first = await s.creditDeposit(d);
      assert.deepEqual(first, { ok: true, balance: 750 + 6_001_000 });
      assert.deepEqual(await s.creditDeposit(d), { ok: false });
      assert.equal(await s.depositExists(d.hash.toUpperCase().replace("0X", "0x")), true);
      assert.equal(await s.balance(A), 750 + 6_001_000);
      const list = await s.deposits(A, 10);
      assert.equal(list.length, 1);
      assert.equal(list[0].credit, 6_001_000);
      assert.equal(list[0].wei, "2000000000000000");
      assert.equal(list[0].block, 144157639);
    });

    test("parallel claims of one deposit credit it once", async () => {
      const d = { hash: "0x" + "cd".repeat(32), address: B, wei: "1", ethUsd: 3000, credit: 7, block: 1 };
      const results = await Promise.all(Array.from({ length: 6 }, () => s.creditDeposit(d)));
      assert.equal(results.filter((r) => r.ok).length, 1);
      assert.equal(await s.balance(B), 7);
    });

    test("agents: create, read with their fee balance, update, list", async () => {
      assert.equal(await s.hasDeposit(A), true);
      assert.equal(await s.hasDeposit("0x" + "9".repeat(40)), false);
      await s.createAgent({ id: "a1a1a1a1a1a1a1a1", owner: A, name: "Mint Owl", symbol: "OWL", instructions: "Be an owl.", status: "sending" });
      await s.createAgent({ id: "b2b2b2b2b2b2b2b2", owner: A, name: "Other", symbol: "OTH", instructions: "Be other.", status: "failed" });
      let a = await s.agent("a1a1a1a1a1a1a1a1");
      assert.equal(a.owner, A.toLowerCase());
      assert.equal(a.status, "sending");
      assert.equal(a.balance, 0);
      assert.equal(a.earnedWei, "0");
      assert.ok(Math.abs(a.createdAt - Date.now()) < 120_000);
      assert.equal(await s.agent("0000000000000000"), null);
      assert.equal(await s.agentsToday(A), 1); // the failed one does not count
      await s.updateAgent(a.id, { status: "confirmed", launchId: "lch_1", token: "0xt", poolId: "0xp", hook: "0xh", block: 500, scannedBlock: 499, logo: "https://x/l.png", error: null });
      a = await s.agent(a.id);
      assert.equal(a.status, "confirmed");
      assert.equal(a.poolId, "0xp");
      assert.equal(a.block, 500);
      assert.equal(a.scannedBlock, 499);
      await assert.rejects(s.updateAgent(a.id, { owner: B }));
      assert.deepEqual((await s.agents()).map((x) => x.id), ["a1a1a1a1a1a1a1a1"]);
      assert.deepEqual((await s.agents({ owner: A })).map((x) => x.id).sort(), ["a1a1a1a1a1a1a1a1", "b2b2b2b2b2b2b2b2"]);
    });

    test("only one caller at a time may poll Pons or scan fees", async () => {
      const polls = await Promise.all(Array.from({ length: 5 }, () => s.claimAgentPoll("a1a1a1a1a1a1a1a1", 60_000)));
      assert.equal(polls.filter(Boolean).length, 1);
      const syncs = await Promise.all(Array.from({ length: 5 }, () => s.claimAgentSync("a1a1a1a1a1a1a1a1", 60_000)));
      assert.equal(syncs.filter(Boolean).length, 1);
    });

    test("a fee sweep credits the agent once, even in parallel", async () => {
      const f = { id: "0x" + "e".repeat(64) + ":3", agentId: "a1a1a1a1a1a1a1a1", wei: "1000000000000000", ethUsd: 3000, credit: 3_000_000, block: 600 };
      const results = await Promise.all(Array.from({ length: 6 }, () => s.creditAgentFee(f)));
      assert.equal(results.filter((r) => r.ok).length, 1);
      const a = await s.agent("a1a1a1a1a1a1a1a1");
      assert.equal(a.balance, 3_000_000);
      assert.equal(a.earnedWei, "1000000000000000");
      assert.equal(await s.balance("agent:a1a1a1a1a1a1a1a1"), 3_000_000);
      assert.deepEqual(await s.reserve("agent:a1a1a1a1a1a1a1a1", 200), { ok: true, balance: 2_999_800 });
    });
  });
}
