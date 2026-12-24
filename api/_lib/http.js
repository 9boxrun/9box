import { store } from "./store.js";

export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

export const fail = (status, error, extra = {}) => json(status, { error, ...extra });

// The public host the browser used. Vercel sets x-forwarded-host.
export function hostOf(request) {
  return request.headers.get("x-forwarded-host") || request.headers.get("host") || new URL(request.url).host;
}

export function originOf(request) {
  const proto = request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "");
  return `${proto}://${hostOf(request)}`;
}

// State-changing calls must come from our own pages.
export function sameOrigin(request) {
  const o = request.headers.get("origin");
  return !o || o === originOf(request);
}

export async function readJson(request, limit = 16_384) {
  const buf = await request.arrayBuffer();
  if (buf.byteLength > limit) throw Object.assign(new Error("Request too large"), { status: 413 });
  try {
    return JSON.parse(new TextDecoder().decode(buf) || "{}");
  } catch {
    throw Object.assign(new Error("Body is not JSON"), { status: 400 });
  }
}

export function cookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export const SESSION_COOKIE = "nb_sess";

export function sessionCookie(token, maxAge) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export async function sessionAddress(request) {
  const token = cookie(request, SESSION_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  return store().sessionAddress(token);
}

// Wraps a handler: storage must be configured, errors become JSON.
export function handler(fn) {
  return async (request) => {
    if (!store()) return fail(503, "Storage is not configured on this deployment.");
    try {
      return await fn(request);
    } catch (e) {
      if (e?.status) return fail(e.status, e.message);
      console.error(e);
      return fail(500, "Something went wrong on our side. Try again.");
    }
  };
}
