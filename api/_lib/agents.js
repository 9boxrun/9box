// Loop agents: a Claude persona with its own coin on Pons. The coin's creator fees pay for chats with it.
//
// Every coin is launched with this deployment's Pons key, so every coin pays its creator fees
// to the same wallet. Each coin's share is counted from its own PoolFeesSwept events
// (the hook emits one per sweep, keyed by the coin's pool id) and credited to that agent.
//
// creatorAmount is in the pool's other currency, which is ETH only for ETH pairs: Pons also
// pairs coins with tokens such as Robinhood stock tokens. So before any fee is credited, the
// pool's Initialize event must show native ETH and the agent's own coin. Only then is the
// agent's hook stored, and fees are scanned only for agents with a hook.
import { randomBytes } from "node:crypto";
import { parseAbi, parseAbiItem } from "viem";
import { publicClient } from "./chainClient.js";
import { CONFIRMATIONS, PONS, SITE_URL } from "./config.js";
import { creditMicro } from "./deposits.js";
import { getLaunch, ponsMessage } from "./pons.js";
import { ethUsd } from "./price.js";
import { store } from "./store.js";

export const agentKey = (id) => `agent:${id}`;
export const newAgentId = () => randomBytes(8).toString("hex");

const FEES_SWEPT = parseAbiItem(
  "event PoolFeesSwept(bytes32 indexed poolId, uint256 protocolAmount, uint256 buybackAmount, uint256 creatorAmount, uint256 tokensLocked)",
);
const FACTORY = parseAbi(["function hookOf(address token) view returns (address)"]);
const INITIALIZE = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
);
const NATIVE = "0x0000000000000000000000000000000000000000";
export const NOT_ETH_PAIR = "This coin's pool is not paired with ETH, so its fees can't be credited to the agent.";
const LOG_SPAN = 1_000_000n; // blocks per log query: about a day of Robinhood Chain
const MAX_SPANS = 20; // per sync call; the next call carries on
const POLL_MS = 2_000; // Pons allows 2 polls a second per key
const SYNC_MS = 60_000;

const bad = (status, m) => Object.assign(new Error(m), { status });

// The fields Pons accepts, checked here first so a typo costs nothing.
export function checkAgentInput(body) {
  const name = String(body?.name ?? "").trim().replace(/\s+/g, " ");
  const symbol = String(body?.symbol ?? "").trim().replace(/^\$/, "").toUpperCase();
  const instructions = String(body?.instructions ?? "").trim();
  if (!/^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/.test(name) || name.length > 32) throw bad(400, "Name: letters, digits and single spaces, up to 32 characters.");
  if (!/^[A-Z0-9]{1,10}$/.test(symbol)) throw bad(400, "Symbol: letters and digits, up to 10 characters.");
  if (instructions.length < 10) throw bad(400, "Write at least a sentence of instructions for the agent.");
  if (instructions.length > 2000) throw bad(400, "Keep the instructions under 2,000 characters.");
  const image = checkImage(body?.image);
  return { name, symbol, instructions, image };
}

// A PNG, JPEG or WebP data URL, at most 1.5 MB. Pons re-encodes and moderates it.
export function checkImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || ""));
  if (!m) throw bad(400, "Add a logo: a PNG, JPEG or WebP image.");
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.length || bytes.length > 1_500_000) throw bad(413, "The logo must be under 1.5 MB.");
  const magic = {
    png: bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    jpeg: bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
    webp: bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP",
  };
  if (!magic[m[1]]) throw bad(400, "That file is not the image type it claims to be.");
  return dataUrl;
}

// The body sent to Pons for an agent's coin.
export function launchFields(agent, image) {
  return {
    name: agent.name,
    symbol: agent.symbol,
    image_base64: image,
    pair_token: "ETH",
    creator_tax_bps: 0,
    buyback_enabled: false,
    socials: { website: `${SITE_URL}/app?agent=${agent.id}` },
  };
}

const PENDING = new Set(["sending", "queued", "submitted"]);

// Moves a pending launch forward by asking Pons, at most every 2 seconds per agent.
export async function refreshLaunch(agent, client = publicClient()) {
  if (!PENDING.has(agent.status)) return agent;
  if (agent.status === "sending") {
    // The launch request never got an answer from Pons: give up after three minutes.
    if (Date.now() - agent.createdAt > 3 * 60_000) {
      await store().updateAgent(agent.id, { status: "failed", error: "The launch request did not reach Pons. Nothing was spent." });
      return store().agent(agent.id);
    }
    return agent;
  }
  if (!agent.launchId || !(await store().claimAgentPoll(agent.id, POLL_MS))) return agent;
  const { status, data } = await getLaunch(agent.launchId);
  if (status !== 200) return agent;
  if (data.status === "queued" || data.status === "submitted") {
    if (data.status !== agent.status || data.tx_hash) await store().updateAgent(agent.id, { status: data.status, txHash: data.tx_hash || null });
  } else if (data.status === "confirmed" && data.token && data.pool_id) {
    await store().updateAgent(agent.id, {
      status: "confirmed",
      token: data.token.toLowerCase(),
      poolId: data.pool_id.toLowerCase(),
      hook: null, // set by checkPool once the pool is shown to be an ETH pair
      txHash: data.tx_hash || null,
      block: Number(data.block),
      scannedBlock: Math.max(Number(data.block) - 1, 0),
      logo: data.logo || agent.logo,
      error: null,
    });
    await checkPool(await store().agent(agent.id), client);
  } else if (data.status === "failed" || data.status === "expired") {
    await store().updateAgent(agent.id, { status: data.status, error: ponsMessage(data.error || { code: data.status }) });
  } else return agent;
  return store().agent(agent.id);
}

// Reads the pool's Initialize event from the launch block. Stores the hook when the pool pairs
// native ETH with the agent's coin through a Pons hook; records why not when it does not.
// Returns true when the agent's fees may be scanned.
export async function checkPool(agent, client = publicClient()) {
  if (agent.hook) return true;
  if (agent.status !== "confirmed" || !agent.poolId || !agent.token || agent.block == null || agent.error) return false;
  try {
    let hook = PONS.hook;
    try {
      const h = await client.readContract({ address: PONS.factory, abi: FACTORY, functionName: "hookOf", args: [agent.token] });
      if (/^0x[0-9a-fA-F]{40}$/.test(h || "") && h.toLowerCase() !== NATIVE) hook = h;
    } catch (e) {
      console.error("hookOf failed, using the default hook", e?.shortMessage || e?.message);
    }
    const block = BigInt(agent.block);
    const logs = await client.getLogs({ address: PONS.poolManager, event: INITIALIZE, args: { id: agent.poolId }, fromBlock: block > 5n ? block - 5n : 0n, toBlock: block + 5n });
    const init = logs[0];
    if (!init) {
      console.error("no Initialize event yet for agent", agent.id); // the next sync looks again
      return false;
    }
    const { currency0, currency1, hooks } = init.args;
    const ethPair = currency0.toLowerCase() === NATIVE && currency1.toLowerCase() === agent.token;
    if (!ethPair || hooks.toLowerCase() !== hook.toLowerCase()) {
      await store().updateAgent(agent.id, { error: NOT_ETH_PAIR });
      return false;
    }
    await store().updateAgent(agent.id, { hook: hook.toLowerCase() });
    return true;
  } catch (e) {
    console.error("pool check failed", agent.id, e?.shortMessage || e?.message);
    return false;
  }
}

// Credits fees swept for the agent's coin since the last scan, at most once a minute per agent.
export async function syncFees(agent, client = publicClient(), price = () => ethUsd()) {
  if (agent.status !== "confirmed" || !agent.poolId) return agent;
  if (!(await store().claimAgentSync(agent.id, SYNC_MS))) return agent;
  if (!agent.hook) {
    if (!(await checkPool(agent, client))) return store().agent(agent.id);
    agent = await store().agent(agent.id);
  }
  try {
    const head = await client.getBlockNumber({ cacheTime: 0 });
    const end = head - BigInt(CONFIRMATIONS);
    let from = BigInt(agent.scannedBlock ?? agent.block ?? 0) + 1n;
    let usd = null;
    for (let i = 0; i < MAX_SPANS && from <= end; i++) {
      const to = from + LOG_SPAN - 1n < end ? from + LOG_SPAN - 1n : end;
      const logs = await client.getLogs({ address: agent.hook, event: FEES_SWEPT, args: { poolId: agent.poolId }, fromBlock: from, toBlock: to });
      for (const log of logs) {
        const wei = log.args.creatorAmount;
        if (!wei || wei <= 0n) continue;
        usd ??= await price();
        if (!usd) return store().agent(agent.id); // no price: stop here, the next sync retries from this block
        await store().creditAgentFee({
          id: `${log.transactionHash.toLowerCase()}:${log.logIndex}`,
          agentId: agent.id,
          wei: wei.toString(),
          ethUsd: usd,
          credit: creditMicro(wei, usd),
          block: Number(log.blockNumber),
        });
      }
      await store().updateAgent(agent.id, { scannedBlock: Number(to) });
      from = to + 1n;
    }
  } catch (e) {
    console.error("fee sync failed", agent.id, e?.shortMessage || e?.message);
  }
  return store().agent(agent.id);
}

// What anyone may see about an agent.
export function publicAgent(a, viewer) {
  return {
    id: a.id,
    name: a.name,
    symbol: a.symbol,
    instructions: a.instructions,
    logo: a.logo,
    status: a.status,
    error: a.error,
    token: a.token,
    txHash: a.txHash,
    mine: !!viewer && viewer.toLowerCase() === a.owner,
    balance: a.balance,
    earnedWei: a.earnedWei,
    createdAt: a.createdAt,
    tradeUrl: a.token ? `${PONS.site}/launchpad/${a.token}` : null,
  };
}
