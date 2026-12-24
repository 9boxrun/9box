import { createPublicClient, defineChain, http } from "viem";
import { CHAIN, rpcUrl } from "./config.js";

export const robinhood = defineChain({
  id: CHAIN.id,
  name: CHAIN.name,
  nativeCurrency: CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [CHAIN.rpc] } },
  blockExplorers: { default: { name: "Blockscout", url: CHAIN.explorer } },
});

let pc;
export function publicClient() {
  pc ??= createPublicClient({ chain: robinhood, transport: http(rpcUrl(), { timeout: 15_000 }) });
  return pc;
}
