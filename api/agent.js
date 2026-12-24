// GET /api/agent?id=…: one agent, its fee credits and its daily replies. Asking also moves a pending launch forward and credits new coin fees.
import { publicAgent, refreshLaunch, syncFees } from "./_lib/agents.js";
import { fail, handler, json, sessionAddress } from "./_lib/http.js";
import { store } from "./_lib/store.js";

export const GET = handler(async (request) => {
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[0-9a-f]{16}$/.test(id)) return fail(404, "That agent does not exist.");
  let agent = await store().agent(id);
  if (!agent) return fail(404, "That agent does not exist.");
  agent = await refreshLaunch(agent);
  agent = await syncFees(agent);
  const [viewer, fees, usage] = await Promise.all([sessionAddress(request), store().agentFees(id, 30), store().usage({ agent: id }, 14)]);
  return json(200, { agent: publicAgent(agent, viewer), fees, usage });
});
