import { MODEL, PRICES, LONG_PROMPT, apiKey } from "./_lib/claude.js";
import { CHAIN, FREE_PER_WALLET, MAX_OUTPUT_TOKENS, TREASURY, freePerDay, markupPct } from "./_lib/config.js";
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
    freeReplies: freePerDay() ? FREE_PER_WALLET : 0,
    model: { ...MODEL, longPromptTokens: LONG_PROMPT, short: price(PRICES.short), long: price(PRICES.long) },
    ready: { storage: !!store(), chat: !!apiKey(), loop: !!ponsKey() },
  });
}
