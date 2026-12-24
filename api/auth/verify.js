import { getAddress, verifyMessage } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { publicClient } from "../_lib/chainClient.js";
import { CHAIN, NONCE_TTL, SESSION_TTL } from "../_lib/config.js";
import { fail, handler, hostOf, json, originOf, readJson, sameOrigin, sessionCookie } from "../_lib/http.js";
import { store } from "../_lib/store.js";

export const POST = handler(async (request) => {
  if (!sameOrigin(request)) return fail(403, "Sign in from this site.");
  const { message, signature } = await readJson(request, 8192);
  if (typeof message !== "string" || typeof signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(signature)) {
    return fail(400, "Missing message or signature.");
  }

  const parsed = parseSiweMessage(message);
  const now = new Date();
  const fresh = parsed.issuedAt && now - parsed.issuedAt < NONCE_TTL * 1000 && parsed.issuedAt - now < 60_000;
  const sameUri = (() => {
    try {
      return new URL(parsed.uri).origin === originOf(request);
    } catch {
      return false;
    }
  })();
  if (
    !parsed.address ||
    parsed.chainId !== CHAIN.id ||
    !fresh ||
    !sameUri ||
    !validateSiweMessage({ message: parsed, domain: hostOf(request), time: now })
  ) {
    return fail(400, "This sign-in message is not valid for this site. Start again.");
  }

  // One use per nonce, and only nonces we issued.
  if (!(await store().takeNonce(parsed.nonce))) {
    return fail(400, "This sign-in request expired. Start again.");
  }

  const address = getAddress(parsed.address);
  let ok = false;
  try {
    ok = await verifyMessage({ address, message, signature });
  } catch {}
  if (!ok) {
    // Smart contract wallets sign with ERC-1271; that needs the chain.
    try {
      ok = await publicClient().verifyMessage({ address, message, signature });
    } catch {}
  }
  if (!ok) return fail(401, "The signature does not match this wallet.");

  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  await store().putSession(token, address, SESSION_TTL);
  return json(200, { address, balance: await store().balance(address) }, { "set-cookie": sessionCookie(token, SESSION_TTL) });
});
