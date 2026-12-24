import { MODEL, PRICES, LONG_PROMPT, apiKey } from "./_lib/claude.js";
import { CHAIN, MAX_OUTPUT_TOKENS, TREASURY, markupPct } from "./_lib/config.js";
import { json } from "./_lib/http.js";
import { ponsKey } from "./_lib/pons.js";
import { ethUsd } from "./_lib/price.js";
import { store } from "./_lib/store.js";

export async function GET() {
  const usd = await ethUsd();
  const m = 1 + markupPct() / 100;
  const price = (p) => ({ inPer1M: +(p.in * m).toFixed(4), outPer1M: +(p.out * m).toFixed(4), cacheReadPer1M: +(p.cacheRead * m).toFixed(4) });
  return json(200, {
    chain: CHAIN,
    treasury: TREASURY,
    ethUsd: usd,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    model: { ...MODEL, longPromptTokens: LONG_PROMPT, short: price(PRICES.short), long: price(PRICES.long) },
    ready: { storage: !!store(), chat: !!apiKey(), loop: !!ponsKey() },
  });
}
