// POST /api/chat {messages, agent?, coin?, market?}: one Claude reply, streamed as server-sent events.
// With coin (an address) or market (true), Claude also gets the live Pons numbers; an agent always gets its own coin's.
// Events: {type:"thinking"}, {type:"text",text}, then {type:"done",stop,cost,payer} or {type:"error",error,cost}.
// The most the reply can cost is reserved first; once it ends the difference is refunded,
// so the charge is exactly what Anthropic's usage numbers say. Chats are not stored.
// A wallet without credits gets a few free replies when FREE_REPLIES_PER_DAY is set.
import { waitUntil } from "@vercel/functions";
import { agentKey } from "./_lib/agents.js";
import { MODEL, apiKey, cleanMessages, client, costMicro, describeError, holdMicro, systemPrompt } from "./_lib/claude.js";
import { MAX_OUTPUT_TOKENS, markupPct } from "./_lib/config.js";
import { facts } from "./_lib/facts.js";
import { takeFree } from "./_lib/free.js";
import { fail, readJson, sameOrigin, sessionAddress } from "./_lib/http.js";
import { store } from "./_lib/store.js";

export async function POST(request) {
  if (!apiKey()) return fail(503, "Chat is not set up on this deployment yet.");
  if (!store()) return fail(503, "Storage is not configured on this deployment.");
  if (!sameOrigin(request)) return fail(403, "Cross-site request refused.");
  const address = await sessionAddress(request);
  if (!address) return fail(401, "Sign in first.");

  let messages;
  let agent = null;
  let want = {};
  try {
    const body = await readJson(request, 400_000);
    messages = cleanMessages(body.messages);
    if (body.agent != null) {
      agent = typeof body.agent === "string" && /^[0-9a-f]{16}$/.test(body.agent) ? await store().agent(body.agent) : null;
      if (!agent) return fail(404, "That agent does not exist.");
      if (agent.status !== "confirmed") return fail(409, "This agent's coin is not live yet.");
      if (agent.token) want = { coin: agent.token };
    } else if (body.coin != null) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(String(body.coin))) return fail(400, "That is not a coin address.");
      want = { coin: String(body.coin).toLowerCase() };
    } else if (body.market === true) want = { market: true };
  } catch (e) {
    return fail(e.status || 400, e.message);
  }

  const system = systemPrompt(agent, await facts(want));
  const markup = markupPct();
  const hold = holdMicro({ system, messages, maxOut: MAX_OUTPUT_TOKENS, markup });

  // An agent's coin fees pay for its chats first; when they run short, the chatter pays.
  let payer = null;
  let short = null;
  if (agent) {
    const r = await store().reserve(agentKey(agent.id), hold);
    if (r.ok) payer = { key: agentKey(agent.id), who: "agent" };
  }
  if (!payer) {
    const r = await store().reserve(address, hold);
    if (r.ok) payer = { key: address, who: "you" };
    else short = r.balance;
  }
  // Without credits, a wallet has a few replies on the house.
  const free = payer ? null : await takeFree(address, hold);
  if (free) payer = { key: "free", who: "free" };
  if (!payer) return fail(402, "Not enough credits for this message.", { need: hold, balance: short });

  let settled = false;
  const settle = async (charge) => {
    if (settled) return;
    settled = true;
    if (free) {
      if (!charge) await free.back();
    } else if (hold !== charge) await store().adjust(payer.key, hold - charge);
    // Daily totals for the dashboards: how many replies and what they cost, never what was said.
    if (charge > 0) await store().addUsage({ key: payer.key, agent: agent?.id || "", micro: charge }).catch((e) => console.error("usage not recorded", e?.message));
  };

  const stream = client().messages.stream({
    model: MODEL.id,
    max_tokens: MAX_OUTPUT_TOKENS,
    system,
    messages,
    // Chat replies gain little from deep thinking and should start fast.
    output_config: { effort: "low" },
    // Caches the conversation so each later turn rereads it at the cache price.
    cache_control: { type: "ephemeral" },
  });
  const it = stream[Symbol.asyncIterator]();

  // Wait for the first event so a refused key or an outage becomes a plain error with no charge.
  let first;
  try {
    first = await it.next();
  } catch (e) {
    await settle(0);
    const [status, message] = describeError(e);
    return fail(status, message);
  }

  let usage = null;
  let cancelled = false;
  let finished;
  const done = new Promise((r) => (finished = r));
  const enc = new TextEncoder();

  const body = new ReadableStream({
    start(controller) {
      const send = (o) => {
        if (cancelled) return;
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
        } catch {}
      };
      const handle = (ev) => {
        if (ev.type === "message_start") usage = { ...ev.message.usage };
        else if (ev.type === "message_delta" && ev.usage) {
          for (const [k, v] of Object.entries(ev.usage)) if (v != null) usage = { ...usage, [k]: v };
        } else if (ev.type === "content_block_start" && ev.content_block.type === "thinking") send({ type: "thinking" });
        else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") send({ type: "text", text: ev.delta.text });
      };
      (async () => {
        let stop = null;
        let error = null;
        try {
          for (let r = first; !r.done; r = await it.next()) handle(r.value);
          const final = await stream.finalMessage();
          usage = final.usage;
          stop = final.stop_reason;
        } catch (e) {
          error = describeError(e)[1].replace(" You were not charged.", "");
        }
        // Without a final message, bill what Anthropic reported so far (at least the prompt).
        const charge = Math.min(costMicro(usage, markup), hold);
        try {
          await settle(charge);
        } catch (e) {
          console.error("settle failed", e?.message);
        }
        send(error ? { type: "error", error, cost: charge } : { type: "done", stop, cost: charge, payer: payer.who });
        if (!cancelled) {
          try {
            controller.close();
          } catch {}
        }
        finished();
      })();
    },
    cancel() {
      // The reader left. Keep reading to the end so the usage numbers still arrive and billing stays exact.
      cancelled = true;
    },
  });
  waitUntil(done);

  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
