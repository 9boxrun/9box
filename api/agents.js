// GET /api/agents: live agents, plus the signed-in wallet's own in any state.
// POST /api/agents {name, symbol, instructions, image}: launches an agent's coin on Pons.
import { checkAgentInput, launchFields, newAgentId, publicAgent } from "./_lib/agents.js";
import { fail, handler, json, readJson, sameOrigin, sessionAddress } from "./_lib/http.js";
import { launch, ponsKey, ponsMessage } from "./_lib/pons.js";
import { store } from "./_lib/store.js";

export const GET = handler(async (request) => {
  const viewer = await sessionAddress(request);
  const [live, mine] = await Promise.all([store().agents({ limit: 60 }), viewer ? store().agents({ owner: viewer, limit: 20 }) : []]);
  return json(200, {
    agents: live.map((a) => publicAgent(a, viewer)),
    mine: mine.map((a) => publicAgent(a, viewer)),
    canLaunch: !!ponsKey(),
  });
});

export const POST = handler(async (request) => {
  if (!ponsKey()) return fail(503, "Launching agents is not set up on this deployment yet.");
  if (!sameOrigin(request)) return fail(403, "Cross-site request refused.");
  const owner = await sessionAddress(request);
  if (!owner) return fail(401, "Sign in first.");
  const input = checkAgentInput(await readJson(request, 2_200_000));

  // Pons allows this deployment a few sponsored launches a day, so each wallet gets one,
  // and only wallets that have added credits can use it.
  if (!(await store().hasDeposit(owner))) return fail(403, "Add credits once before launching an agent.");
  if ((await store().agentsToday(owner)) >= 1) return fail(429, "One agent per wallet per day. Try again tomorrow.");

  const agent = { id: newAgentId(), owner, name: input.name, symbol: input.symbol, instructions: input.instructions, status: "sending" };
  await store().createAgent(agent);

  // The agent id is the idempotency key: a retried request returns the same launch.
  const { status, data } = await launch(launchFields(agent, input.image), agent.id);
  if (status !== 202 || !data?.id) {
    const message = ponsMessage(data?.error);
    if (data?.error?.code === "unauthorized") console.error("Pons refused PONS_API_KEY");
    await store().updateAgent(agent.id, { status: "failed", error: message });
    return fail(status >= 400 && status < 600 ? (status === 401 ? 502 : status) : 502, message);
  }
  await store().updateAgent(agent.id, { status: data.status || "queued", launchId: data.id, logo: data.logo || null });
  return json(202, { agent: publicAgent(await store().agent(agent.id), owner), pollAfterMs: data.poll_after_ms || 2000 });
});
