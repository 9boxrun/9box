import { cookie, fail, handler, json, SESSION_COOKIE, sameOrigin, sessionCookie } from "../_lib/http.js";
import { store } from "../_lib/store.js";

export const POST = handler(async (request) => {
  if (!sameOrigin(request)) return fail(403, "Sign out from this site.");
  const token = cookie(request, SESSION_COOKIE);
  if (token && /^[0-9a-f]{64}$/.test(token)) await store().dropSession(token);
  return json(200, { ok: true }, { "set-cookie": sessionCookie("", 0) });
});
