import { generateSiweNonce } from "viem/siwe";
import { NONCE_TTL } from "../_lib/config.js";
import { handler, json } from "../_lib/http.js";
import { store } from "../_lib/store.js";

export const GET = handler(async () => {
  const nonce = generateSiweNonce();
  await store().putNonce(nonce, NONCE_TTL);
  return json(200, { nonce });
});
