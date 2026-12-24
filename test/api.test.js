// Sign-in, sessions, chat billing and Loop agents, with an in-memory store,
// a local stand-in for Anthropic's streaming API and one for the Pons launch API. Run: npm test
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";

process.env.NINEBOX_MEMORY_DB = "1";
process.env.ANTHROPIC_API_KEY = "test-key-for-mock-anthropic";
process.env.PONS_API_KEY = "pons_test_key";
process.env.RPC_URL = "http://127.0.0.1:1"; // no chain in these tests
// Live data for chats: unreadable unless a test says otherwise.
const { resetMarket } = await import("../api/_lib/market.js");
resetMarket({ readContract: async () => { throw new Error("no chain"); }, getBlock: async () => { throw new Error("no chain"); } });

const ORIGIN = "https://9box.test";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// ---------- stand-in for api.anthropic.com ----------
const claude = { calls: [], mode: "ok", usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, out: 200 };
const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;
// ---------- stand-in for launchapi.ponsfamily.com ----------
const pons = { calls: [], launchStatus: 202, launchBody: null, poll: { status: "submitted" } };
let servers = [];

function listen(handler) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => handler(req, res, Buffer.concat(chunks).toString()));
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
    servers.push(s);
  });
}

before(async () => {
  const a = await listen((req, res, body) => {
    claude.calls.push({ url: req.url, headers: req.headers, body: JSON.parse(body || "{}") });
    if (claude.mode === "unauthorized") {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const events = [
      sse("message_start", { message: { id: "msg_test", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { ...claude.usage, output_tokens: 1 } } }),
      sse("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
      sse("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "sig" } }),
      sse("content_block_stop", { index: 0 }),
      sse("content_block_start", { index: 1, content_block: { type: "text", text: "" } }),
      sse("content_block_delta", { index: 1, delta: { type: "text_delta", text: "Hello" } }),
    ];
    if (claude.mode === "midError") {
      events.push(sse("error", { error: { type: "overloaded_error", message: "Overloaded" } }));
    } else {
      events.push(
        sse("content_block_delta", { index: 1, delta: { type: "text_delta", text: " there" } }),
        sse("content_block_stop", { index: 1 }),
        sse("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: claude.out } }),
        sse("message_stop", {}),
      );
    }
    let i = 0;
    const tick = setInterval(() => {
      res.write(events[i++]);
      if (i === events.length) {
        clearInterval(tick);
        res.end();
      }
    }, 10);
  });
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${a.address().port}`;

  const p = await listen((req, res, body) => {
    pons.calls.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
    res.setHeader("content-type", "application/json");
    if (req.method === "POST" && req.url === "/launches") {
      res.writeHead(pons.launchStatus);
      return res.end(JSON.stringify(pons.launchBody ?? { id: "lch_test1", status: "queued", logo: "https://ipfs.test/ipfs/cid1", predicted_token: "0x" + "1".repeat(40), poll_after_ms: 2000 }));
    }
    if (req.method === "GET" && req.url.startsWith("/launches/")) {
      res.writeHead(200);
      return res.end(JSON.stringify({ id: req.url.split("/").pop(), ...pons.poll }));
    }
    res.writeHead(404);
    res.end("{}");
  });
  process.env.NINEBOX_TEST_PONS = `http://127.0.0.1:${p.address().port}`;
});
after(() => servers.forEach((s) => s.close()));

const api = async (path) => import(`../api/${path}`);
const store = () => import("../api/_lib/store.js");

async function signIn(account, overrides = {}) {
  const { GET } = await api("auth/nonce.js");
  const { nonce } = await (await GET(new Request(`${ORIGIN}/api/auth/nonce`))).json();
  const message = createSiweMessage({
    domain: "9box.test",
    address: account.address,
    statement: "Sign in to 9box.run",
    uri: ORIGIN,
    version: "1",
    chainId: 4663,
    nonce,
    issuedAt: new Date(),
    ...overrides,
  });
  const signature = await (overrides.signer || account).signMessage({ message });
  const { POST } = await api("auth/verify.js");
  const res = await POST(
    new Request(`${ORIGIN}/api/auth/verify`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ message, signature }),
    }),
  );
  const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
  return { res, cookie, message, signature };
}

describe("wallet sign-in", () => {
  const account = privateKeyToAccount(generatePrivateKey());

  test("a valid signature opens a session", async () => {
    const { res, cookie } = await signIn(account);
    assert.equal(res.status, 200);
    assert.match(cookie, /^nb_sess=[0-9a-f]{64}$/);
    assert.match(res.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
    const { GET } = await api("me.js");
    const me = await GET(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }));
    assert.equal(me.status, 200);
    const body = await me.json();
    assert.equal(body.address, account.address);
    assert.equal(body.balance, 0);
  });

  test("a nonce works once", async () => {
    const first = await signIn(account);
    assert.equal(first.res.status, 200);
    const { POST } = await api("auth/verify.js");
    const again = await POST(
      new Request(`${ORIGIN}/api/auth/verify`, {
        method: "POST",
        headers: { origin: ORIGIN },
        body: JSON.stringify({ message: first.message, signature: first.signature }),
      }),
    );
    assert.equal(again.status, 400);
  });

  test("another site's message, another chain or another signer is refused", async () => {
    assert.equal((await signIn(account, { domain: "evil.test" })).res.status, 400);
    assert.equal((await signIn(account, { chainId: 1 })).res.status, 400);
    assert.equal((await signIn(account, { uri: "https://evil.test" })).res.status, 400);
    const other = privateKeyToAccount(generatePrivateKey());
    assert.equal((await signIn(account, { signer: other })).res.status, 401);
  });

  test("a cross-site request is refused", async () => {
    const { POST } = await api("auth/verify.js");
    const res = await POST(new Request(`${ORIGIN}/api/auth/verify`, { method: "POST", headers: { origin: "https://evil.test" }, body: "{}" }));
    assert.equal(res.status, 403);
  });

  test("no cookie, no account", async () => {
    const { GET } = await api("me.js");
    assert.equal((await GET(new Request(`${ORIGIN}/api/me`))).status, 401);
    assert.equal((await GET(new Request(`${ORIGIN}/api/me`, { headers: { cookie: "nb_sess=" + "0".repeat(64) } }))).status, 401);
  });

  test("sign out ends the session", async () => {
    const { cookie } = await signIn(account);
    const { POST } = await api("auth/logout.js");
    await POST(new Request(`${ORIGIN}/api/auth/logout`, { method: "POST", headers: { origin: ORIGIN, cookie } }));
    const { GET } = await api("me.js");
    assert.equal((await GET(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }))).status, 401);
  });
});


const db = async () => (await store()).store();
const setBalance = async (key, v) => {
  const s = await db();
  await s.adjust(key, v - (await s.balance(key)));
};
const fundOnce = async (address) =>
  (await db()).creditDeposit({ hash: "0x" + Math.random().toString(16).slice(2).padEnd(64, "0"), address, wei: "1", ethUsd: 3000, credit: 0, block: 1 });

async function chat(cookie, body, headers = {}) {
  const { POST } = await api("chat.js");
  return POST(
    new Request(`${ORIGIN}/api/chat`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}
const events = (text) =>
  text
    .split("\n\n")
    .filter(Boolean)
    .map((p) => JSON.parse(p.replace(/^data: /, "")));
const hello = { messages: [{ role: "user", content: "Hi" }] };

describe("chat with Claude Haiku", () => {
  const account = privateKeyToAccount(generatePrivateKey());
  let cookie;
  const balance = async () => (await db()).balance(account.address);
  before(async () => {
    cookie = (await signIn(account)).cookie;
  });

  test("streams the text and bills Anthropic's reported usage exactly", async () => {
    await setBalance(account.address, 1_000_000);
    claude.calls.length = 0;
    claude.mode = "ok";
    claude.usage = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    claude.out = 200;
    const res = await chat(cookie, hello);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    const ev = events(await res.text());
    assert.deepEqual(ev.slice(0, 3), [{ type: "thinking" }, { type: "text", text: "Hello" }, { type: "text", text: " there" }]);
    // 1000 prompt tokens at $0.10/M + 200 output tokens at $0.50/M = 200 micro-USD
    assert.deepEqual(ev.at(-1), { type: "done", stop: "end_turn", cost: 200, payer: "you" });
    assert.equal(await balance(), 1_000_000 - 200);

    const call = claude.calls[0];
    assert.equal(call.url, "/v1/messages");
    assert.equal(call.headers.authorization, "Bearer test-key-for-mock-anthropic");
    assert.equal(call.headers.cookie, undefined);
    assert.equal(call.body.model, "claude-haiku-5-5");
    assert.equal(call.body.max_tokens, 4096);
    assert.equal(call.body.stream, true);
    assert.deepEqual(call.body.output_config, { effort: "low" });
    assert.deepEqual(call.body.cache_control, { type: "ephemeral" });
    assert.deepEqual(call.body.messages, hello.messages);
    assert.match(call.body.system, /9box\.run/);
    assert.equal(call.body.temperature, undefined);
  });

  test("cache writes and reads are billed at their own rates", async () => {
    await setBalance(account.address, 1_000_000);
    claude.usage = { input_tokens: 10, cache_creation_input_tokens: 500, cache_read_input_tokens: 2000 };
    claude.out = 100;
    await (await chat(cookie, hello)).text();
    // 10*0.10 + 500*0.125 + 2000*0.01 + 100*0.50 = 133.5, rounded up
    assert.equal(await balance(), 1_000_000 - 134);
    claude.usage = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    claude.out = 200;
  });

  test("a reader that leaves early is still billed exactly", async () => {
    await setBalance(account.address, 1_000_000);
    const res = await chat(cookie, hello);
    const reader = res.body.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await balance(), 1_000_000 - 200);
  });

  test("a stream that breaks bills only what Anthropic reported", async () => {
    await setBalance(account.address, 1_000_000);
    claude.mode = "midError";
    const ev = events(await (await chat(cookie, hello)).text());
    assert.equal(ev.at(-1).type, "error");
    // the prompt (1000 tokens = 100) and the 1 output token reported at the start (0.5), rounded up
    assert.equal(ev.at(-1).cost, 101);
    assert.equal(await balance(), 1_000_000 - 101);
    claude.mode = "ok";
  });

  test("not enough credits: refused before anything is sent", async () => {
    await setBalance(account.address, 50);
    claude.calls.length = 0;
    const res = await chat(cookie, hello);
    assert.equal(res.status, 402);
    assert.equal(claude.calls.length, 0);
    assert.equal(await balance(), 50);
  });

  describe("free replies for a wallet without credits", () => {
    const today = () => `day:${new Date().toISOString().slice(0, 10)}`;
    const fresh = async () => {
      const a = privateKeyToAccount(generatePrivateKey());
      return { address: a.address, cookie: (await signIn(a)).cookie };
    };
    const me = async (c) => (await (await api("me.js")).GET(new Request(`${ORIGIN}/api/me`, { headers: { cookie: c } }))).json();
    after(() => delete process.env.FREE_REPLIES_PER_DAY);

    test("off unless a daily cap is set", async () => {
      const w = await fresh();
      assert.equal((await me(w.cookie)).free, 0);
      assert.equal((await chat(w.cookie, hello)).status, 402);
    });

    test("three per wallet, then credits are needed", async () => {
      process.env.FREE_REPLIES_PER_DAY = "100";
      const w = await fresh();
      for (let i = 3; i > 0; i--) {
        assert.equal((await me(w.cookie)).free, i);
        const res = await chat(w.cookie, hello);
        assert.equal(res.status, 200);
        assert.deepEqual(events(await res.text()).at(-1), { type: "done", stop: "end_turn", cost: 200, payer: "free" });
      }
      assert.equal((await me(w.cookie)).free, 0);
      assert.equal((await chat(w.cookie, hello)).status, 402);
      assert.equal(await (await db()).balance(w.address), 0);
      assert.equal(await (await db()).balance("free"), 0);
    });

    test("a wallet with credits pays with them and keeps its free replies", async () => {
      const w = await fresh();
      await setBalance(w.address, 1_000_000);
      assert.equal(events(await (await chat(w.cookie, hello)).text()).at(-1).payer, "you");
      assert.equal((await me(w.cookie)).free, 3);
    });

    test("one cap a day for everyone, and a refused wallet loses nothing", async () => {
      const used = await (await db()).freeUsed(today());
      process.env.FREE_REPLIES_PER_DAY = String(used + 1);
      const [a, b] = [await fresh(), await fresh()];
      assert.equal((await chat(a.cookie, hello)).status, 200);
      assert.equal((await chat(b.cookie, hello)).status, 402);
      assert.equal(await (await db()).freeUsed(b.address), 0);
      process.env.FREE_REPLIES_PER_DAY = "100";
      assert.equal((await me(b.cookie)).free, 3);
    });

    test("no answer from Claude, no free reply used", async () => {
      const w = await fresh();
      const used = await (await db()).freeUsed(today());
      claude.mode = "unauthorized";
      assert.equal((await chat(w.cookie, hello)).status, 502);
      claude.mode = "ok";
      assert.equal((await me(w.cookie)).free, 3);
      assert.equal(await (await db()).freeUsed(today()), used);
    });

    test("a question that could cost more than half a cent is not free", async () => {
      const w = await fresh();
      const big = { messages: [{ role: "user", content: "x".repeat(19_000) }, { role: "assistant", content: "y".repeat(19_000) }, { role: "user", content: "Hi" }] };
      assert.equal((await chat(w.cookie, big)).status, 402);
      assert.equal((await me(w.cookie)).free, 3);
    });

    test("ten requests at once still get three", async () => {
      const w = await fresh();
      const all = await Promise.all([...Array(10)].map(() => chat(w.cookie, hello)));
      assert.equal(all.filter((r) => r.status === 200).length, 3);
      await Promise.all(all.map((r) => r.text()));
    });
  });

  test("Anthropic refusing the key costs nothing and is not a session error", async () => {
    await setBalance(account.address, 1_000_000);
    claude.mode = "unauthorized";
    const res = await chat(cookie, hello);
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /not charged/);
    assert.equal(await balance(), 1_000_000);
    claude.mode = "ok";
  });

  test("bad message lists, no session and cross-site requests are refused", async () => {
    await setBalance(account.address, 1_000_000);
    claude.calls.length = 0;
    assert.equal((await chat(cookie, { messages: [] })).status, 400);
    assert.equal((await chat(cookie, { messages: [{ role: "assistant", content: "x" }] })).status, 400);
    assert.equal((await chat(cookie, { messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] })).status, 400);
    assert.equal((await chat(cookie, { messages: [{ role: "user", content: "x".repeat(20_001) }] })).status, 400);
    assert.equal((await chat(cookie, { messages: [{ role: "user", content: "hi" }], agent: "nope" })).status, 404);
    assert.equal((await chat("", hello)).status, 401);
    assert.equal((await chat(cookie, hello, { origin: "https://evil.test" })).status, 403);
    assert.equal(claude.calls.length, 0);
  });
});

describe("Loop agents on Pons", () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  let cookie;
  let otherCookie;
  const launchBody = { name: "Mint Owl", symbol: "owl", instructions: "Answer like a calm owl who knows Robinhood Chain.", image: PNG };
  const create = async (c, body = launchBody) => {
    const { POST } = await api("agents.js");
    return POST(new Request(`${ORIGIN}/api/agents`, { method: "POST", headers: { cookie: c, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }));
  };
  before(async () => {
    cookie = (await signIn(owner)).cookie;
    otherCookie = (await signIn(other)).cookie;
  });

  test("a wallet that never added credits cannot launch", async () => {
    pons.calls.length = 0;
    const res = await create(cookie);
    assert.equal(res.status, 403);
    assert.equal(pons.calls.length, 0);
  });

  test("bad fields are refused before Pons is asked", async () => {
    await fundOnce(owner.address);
    pons.calls.length = 0;
    for (const body of [
      { ...launchBody, name: "Bad  !name" },
      { ...launchBody, name: "x".repeat(33) },
      { ...launchBody, symbol: "TOOLONGSYMB" },
      { ...launchBody, instructions: "short" },
      { ...launchBody, image: "data:image/png;base64,AAAA" },
      { ...launchBody, image: "https://example.com/logo.png" },
    ]) {
      assert.equal((await create(cookie, body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.equal(pons.calls.length, 0);
  });

  let agentId;
  test("launch sends Pons the coin's fields with the key and an idempotency key", async () => {
    pons.calls.length = 0;
    pons.launchStatus = 202;
    pons.launchBody = null;
    const res = await create(cookie);
    assert.equal(res.status, 202);
    const { agent } = await res.json();
    agentId = agent.id;
    assert.match(agent.id, /^[0-9a-f]{16}$/);
    assert.equal(agent.status, "queued");
    assert.equal(agent.symbol, "OWL");
    assert.equal(agent.mine, true);
    const call = pons.calls[0];
    assert.equal(call.headers.authorization, "Bearer pons_test_key");
    assert.equal(call.headers["idempotency-key"], agent.id);
    assert.match(call.headers["user-agent"], /9box\.run/);
    assert.deepEqual(call.body, {
      name: "Mint Owl",
      symbol: "OWL",
      image_base64: PNG,
      pair_token: "ETH",
      creator_tax_bps: 0,
      buyback_enabled: false,
      socials: { website: `https://9box.run/app?agent=${agent.id}` },
    });
  });

  test("one launch per wallet per day", async () => {
    pons.calls.length = 0;
    assert.equal((await create(cookie)).status, 429);
    assert.equal(pons.calls.length, 0);
  });

  test("a launch Pons refuses is marked failed and does not use the day's launch", async () => {
    await fundOnce(other.address);
    pons.launchStatus = 422;
    pons.launchBody = { error: { code: "name_blocked", message: "blocked" } };
    const res = await create(otherCookie, { ...launchBody, name: "Blocked Name" });
    assert.equal(res.status, 422);
    assert.match((await res.json()).error, /does not allow this name/);
    const mine = await (await db()).agents({ owner: other.address });
    assert.equal(mine[0].status, "failed");
    pons.launchStatus = 202;
    pons.launchBody = null;
    assert.equal((await create(otherCookie, { ...launchBody, name: "Second Try" })).status, 202);
  });

  test("polling moves the launch to confirmed and reads the coin's hook", async () => {
    const { refreshLaunch } = await import("../api/_lib/agents.js");
    const s = await db();
    pons.poll = { status: "submitted", tx_hash: "0x" + "a".repeat(64) };
    let a = await refreshLaunch(await s.agent(agentId));
    assert.equal(a.status, "submitted");
    // a second poll within 2 seconds does not reach Pons
    pons.calls.length = 0;
    await refreshLaunch(a);
    assert.equal(pons.calls.length, 0);
    await s.resetAgentClocks(agentId);
    pons.poll = { status: "confirmed", version: "v3", token: "0x" + "B".repeat(40), pool_id: "0x" + "C".repeat(64), tx_hash: "0x" + "a".repeat(64), block: 500, logo: "https://ipfs.test/ipfs/cid1" };
    const hook = "0x" + "d".repeat(40);
    const inits = [];
    const chain = {
      readContract: async ({ functionName, args }) => (functionName === "hookOf" && args[0] === "0x" + "b".repeat(40) ? hook : null),
      getLogs: async (q) => {
        inits.push(q);
        return [{ args: { id: q.args.id, currency0: "0x" + "0".repeat(40), currency1: "0x" + "B".repeat(40), hooks: hook } }];
      },
    };
    a = await refreshLaunch(await s.agent(agentId), chain);
    assert.equal(a.status, "confirmed");
    assert.equal(a.token, "0x" + "b".repeat(40));
    assert.equal(a.poolId, "0x" + "c".repeat(64));
    assert.equal(a.scannedBlock, 499);
    // the hook is stored only after the pool's Initialize event shows ETH paired with this coin
    assert.equal(inits[0].address, "0x8366a39CC670B4001A1121B8F6A443A643e40951");
    assert.equal(inits[0].args.id, "0x" + "c".repeat(64));
    assert.equal(inits[0].fromBlock, 495n);
    assert.equal(inits[0].toBlock, 505n);
    assert.equal(a.hook, hook);
    assert.equal(a.error, null);
  });

  test("a coin whose pool is not paired with ETH never gets fees credited", async () => {
    const { checkPool, syncFees, NOT_ETH_PAIR } = await import("../api/_lib/agents.js");
    const s = await db();
    const id = "e".repeat(16);
    await s.createAgent({ id, owner: "0x" + "4".repeat(40), name: "Stock Pair", symbol: "SPR", instructions: "paired with a stock token", status: "confirmed" });
    await s.updateAgent(id, { token: "0x" + "1".repeat(40), poolId: "0x" + "2".repeat(64), block: 700, scannedBlock: 699 });
    const queries = [];
    const chain = {
      readContract: async () => "0x" + "d".repeat(40),
      getBlockNumber: async () => 2000n,
      getLogs: async (q) => {
        queries.push(q);
        if (q.args.id) return [{ args: { id: q.args.id, currency0: "0x" + "3".repeat(40), currency1: "0x" + "1".repeat(40), hooks: "0x" + "d".repeat(40) } }];
        return [{ transactionHash: "0x" + "9".repeat(64), logIndex: 1, blockNumber: 800n, args: { poolId: q.args.poolId, creatorAmount: 10n ** 21n } }];
      },
    };
    assert.equal(await checkPool(await s.agent(id), chain), false);
    let a = await s.agent(id);
    assert.equal(a.hook, null);
    assert.equal(a.error, NOT_ETH_PAIR);
    a = await syncFees(a, chain, async () => 3000);
    assert.equal(a.balance, 0);
    assert.equal(queries.filter((q) => q.args.poolId).length, 0, "no fee scan for a non-ETH pool");
    await s.updateAgent(id, { status: "failed" }); // keep the lists the later tests read unchanged
  });

  test("swept creator fees for the coin become the agent's credits, once", async () => {
    const { syncFees } = await import("../api/_lib/agents.js");
    const s = await db();
    const queries = [];
    const log = (n, wei) => ({ transactionHash: "0x" + String(n).repeat(64), logIndex: 3, blockNumber: 600n, args: { poolId: "0x" + "c".repeat(64), creatorAmount: wei } });
    const fake = {
      getBlockNumber: async () => 1000n,
      getLogs: async (q) => {
        queries.push(q);
        return [log(1, 10n ** 15n), log(2, 0n)];
      },
    };
    let a = await syncFees(await s.agent(agentId), fake, async () => 3000);
    assert.equal(queries[0].address, "0x" + "d".repeat(40));
    assert.equal(queries[0].args.poolId, "0x" + "c".repeat(64));
    assert.equal(queries[0].fromBlock, 500n);
    assert.equal(queries[0].toBlock, 998n);
    // 0.001 ETH at $3000 = $3
    assert.equal(a.balance, 3_000_000);
    assert.equal(a.earnedWei, (10n ** 15n).toString());
    assert.equal(a.scannedBlock, 998);
    // the same sweep seen again is not credited twice
    await s.resetAgentClocks(agentId);
    a = await syncFees(a, fake, async () => 3000);
    assert.equal(a.balance, 3_000_000);
  });

  test("chats with the agent are paid from its fees, then by the chatter", async () => {
    const s = await db();
    await setBalance(other.address, 1_000_000);
    claude.calls.length = 0;
    let ev = events(await (await chat(otherCookie, { ...hello, agent: agentId })).text());
    assert.equal(ev.at(-1).payer, "agent");
    assert.equal((await s.agent(agentId)).balance, 3_000_000 - 200);
    assert.equal(await s.balance(other.address), 1_000_000);
    assert.match(claude.calls[0].body.system, /Mint Owl/);
    assert.match(claude.calls[0].body.system, /calm owl/);

    await setBalance(`agent:${agentId}`, 0);
    ev = events(await (await chat(otherCookie, { ...hello, agent: agentId })).text());
    assert.equal(ev.at(-1).payer, "you");
    assert.equal(await s.balance(other.address), 1_000_000 - 200);
  });

  test("replies are counted for the agent and the payer, without their text", async () => {
    const { GET } = await api("agent.js");
    const r = await (await GET(new Request(`${ORIGIN}/api/agent?id=${agentId}`))).json();
    assert.equal(r.usage.at(-1).replies, 2);
    assert.equal(r.usage.at(-1).micro, 400);
    assert.ok(r.fees.length >= 1 && /^0x/.test(r.fees[0].tx));
    const me = await (await (await api("me.js")).GET(new Request(`${ORIGIN}/api/me`, { headers: { cookie: otherCookie } }))).json();
    assert.equal(me.usage.at(-1).micro, 200);
  });

  test("a market or coin question carries live data, or says it could not be read", async () => {
    await setBalance(other.address, 1_000_000);
    claude.calls.length = 0;
    await (await chat(otherCookie, { ...hello, market: true })).text();
    assert.match(claude.calls[0].body.system, /could not be read/);
    assert.equal((await chat(otherCookie, { ...hello, coin: "nope" })).status, 400);
    claude.calls.length = 0;
    await (await chat(otherCookie, hello)).text();
    assert.ok(!/live/i.test(claude.calls[0].body.system));
  });

  test("an agent whose coin is not live cannot chat", async () => {
    const pending = (await (await db()).agents({ owner: other.address })).find((a) => a.status === "queued");
    assert.equal((await chat(otherCookie, { ...hello, agent: pending.id })).status, 409);
  });

  test("the public list shows live agents only, and each wallet its own", async () => {
    const { GET } = await api("agents.js");
    const anon = await (await GET(new Request(`${ORIGIN}/api/agents`))).json();
    assert.deepEqual(anon.agents.map((a) => a.id), [agentId]);
    assert.equal(anon.agents[0].tradeUrl, `https://ponsfamily.com/launchpad/0x${"b".repeat(40)}`);
    assert.deepEqual(anon.mine, []);
    assert.equal(JSON.stringify(anon).includes(owner.address.toLowerCase().slice(2)), false, "no creator wallet in public data");
    const mine = await (await GET(new Request(`${ORIGIN}/api/agents`, { headers: { cookie: otherCookie } }))).json();
    assert.deepEqual(mine.mine.map((a) => a.status).sort(), ["failed", "queued"]);
  });
});

describe("pricing helpers", async () => {
  const { costMicro, holdMicro } = await import("../api/_lib/claude.js");
  const { creditMicro } = await import("../api/_lib/deposits.js");

  test("prompts over 100K tokens are billed at the long rates", () => {
    assert.equal(costMicro({ input_tokens: 150_000, output_tokens: 200 }, 0), 75_500);
    assert.equal(costMicro({ input_tokens: 1000, output_tokens: 200 }, 20), 240);
  });

  test("the hold always covers the reply", () => {
    const messages = [{ role: "user", content: "x".repeat(5000) }];
    const hold = holdMicro({ system: "s", messages, maxOut: 4096, markup: 0 });
    // A token is never shorter than a byte, so even if every byte came back as a cache-write token
    // plus the full output cap, the hold covers it.
    const bytes = 1 + Buffer.byteLength(JSON.stringify(messages));
    assert.ok(hold >= costMicro({ cache_creation_input_tokens: bytes, output_tokens: 4096 }, 0));
    // and a prompt near the long-rate line is held at the long rates
    const big = [{ role: "user", content: "x".repeat(19_000) }, { role: "assistant", content: "y".repeat(19_000) }];
    const many = Array.from({ length: 3 }, () => big).flat().concat([{ role: "user", content: "z".repeat(19_000) }]);
    const bigBytes = 1 + Buffer.byteLength(JSON.stringify(many));
    assert.ok(bigBytes > 100_000);
    assert.ok(holdMicro({ system: "s", messages: many, maxOut: 4096, markup: 0 }) >= costMicro({ cache_creation_input_tokens: bigBytes, output_tokens: 4096 }, 0));
  });

  test("ETH converts to micro-USD, rounded down", () => {
    assert.equal(creditMicro(10n ** 18n, 3000), 3_000_000_000);
    assert.equal(creditMicro(5n * 10n ** 14n, 3000.5), 1_500_250);
  });
});
