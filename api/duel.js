// GET /api/duel?id=…: one duel with its score. GET /api/duel: the newest duels.
// POST /api/duel { picks: [nine coin addresses], vs?: <duel id> }: starts one. Nobody signs in and nothing about the visitor is kept.
import { startDuel, withScores } from "./_lib/duel.js";
import { fail, handler, json, readJson, sameOrigin } from "./_lib/http.js";
import { today } from "./_lib/nine.js";
import { store } from "./_lib/store.js";
import { isId } from "../shared/duel.js";

const BUSY = "Robinhood Chain could not be read right now. Trying again shortly.";
// Errors with a status are for the visitor; anything else is the chain not answering.
const guard = (fn) =>
  handler(async (request) => {
    try {
      return await fn(request);
    } catch (e) {
      if (e?.status) throw e;
      console.error("duel failed", e?.shortMessage || e?.message);
      return fail(502, BUSY);
    }
  });

export const GET = guard(async (request) => {
  const db = store();
  const id = new URL(request.url).searchParams.get("id");
  if (id == null) {
    const list = await withScores(db, await db.duels(12));
    return json(200, { at: Math.floor(Date.now() / 1000), duels: list }, { "cache-control": "public, max-age=0, s-maxage=20, stale-while-revalidate=600" });
  }
  const duel = isId(id) ? await db.duel(id) : null;
  if (!duel) return fail(404, "That duel does not exist.");
  const [d] = await withScores(db, [duel], { settle: 1 });
  return json(200, { duel: d }, { "cache-control": d.final ? "public, max-age=60, s-maxage=86400" : "public, max-age=0, s-maxage=8" });
});

export const POST = guard(async (request) => {
  if (!sameOrigin(request)) return fail(403, "Start a duel from 9box.run.");
  const body = await readJson(request, 2_048);
  const id = await startDuel(store(), body, { rules: today });
  const [duel] = await withScores(store(), [await store().duel(id)]);
  return json(201, { duel });
});
