// The Pons launch API (https://docs.ponsfamily.com/launch-api/overview).
// Pons signs and sends each launch from its own wallets and pays the gas and launch fee.
// The wallet that owns PONS_API_KEY becomes every coin's creator fee recipient.
import { PONS } from "./config.js";

export const ponsKey = () => process.env.PONS_API_KEY || "";

function base() {
  // Test-only override, honored only together with the in-memory store.
  const t = process.env.NINEBOX_TEST_PONS;
  return t && process.env.NINEBOX_MEMORY_DB === "1" ? t : PONS.api;
}

async function call(path, { method = "GET", body, idempotencyKey } = {}) {
  const headers = { authorization: `Bearer ${ponsKey()}`, "user-agent": "9box.run/1.0", accept: "application/json" };
  if (body) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  let res;
  try {
    res = await fetch(base() + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    console.error("Pons unreachable", e?.message);
    return { status: 0, data: { error: { code: "unavailable" } } };
  }
  let data = {};
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

export const launch = (fields, idempotencyKey) => call("/launches", { method: "POST", body: fields, idempotencyKey });
export const getLaunch = (id) => call(`/launches/${encodeURIComponent(id)}`);

// What to tell the user for each error code Pons documents.
const MESSAGES = {
  unauthorized: "Pons refused this deployment's key.",
  invalid_params: "Pons refused one of the fields.",
  name_blocked: "Pons does not allow this name or symbol. Pick another.",
  duplicate_launch: "This name and symbol were launched minutes ago.",
  idempotency_conflict: "This launch was already sent with different details.",
  economics_changed: "Pons changed its launch terms while this launch waited. Launch it again.",
  rate_limited: "Pons is limiting launches right now. Try again in a minute.",
  budget_exhausted: "Pons has used today's gas budget. Launches open again after 00:00 UTC.",
  daily_limit_reached: "9box.run has used its launches on Pons for today. Try again after 00:00 UTC.",
  sponsor_paused: "Pons has paused sponsored launches. Try again later.",
  unsupported_image: "Use a PNG, JPEG or WebP logo.",
  image_too_large: "The logo is too large.",
  moderation_rejected: "Pons refused this logo. Use a different image.",
  upload_unavailable: "Pons could not store the logo right now. Try again later.",
  gas_too_high: "Gas stayed too high for Pons to send the launch. Nothing was spent. Launch it again.",
  expired: "Pons did not send the launch in time. Nothing was spent. Launch it again.",
  reverted: "The launch transaction failed on chain. No coin was made. Launch it again.",
  send_refused: "Pons could not send the launch. No coin was made. Launch it again.",
  busy: "Pons is busy. Try again in a minute.",
  unavailable: "Pons could not be reached. Try again in a minute.",
  internal: "Pons had an error. Try again in a minute.",
};

export function ponsMessage(error) {
  const code = error?.code;
  if (code === "invalid_params" && error?.message) return `Pons refused one of the fields: ${error.message}`;
  return MESSAGES[code] || "Pons could not launch this coin. Try again later.";
}
