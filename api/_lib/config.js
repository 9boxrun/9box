// Fixed facts of the deployment. Secrets come only from the environment.
import { COIN } from "../../shared/coin.js";

export const CHAIN = Object.freeze({
  id: 4663,
  hex: "0x1237",
  name: "Robinhood Chain",
  rpc: "https://rpc.mainnet.chain.robinhood.com",
  explorer: "https://robinhoodchain.blockscout.com",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
});

// Where users send ETH for credits. Set by the owner on 2026-12-22.
export const TREASURY = (process.env.TREASURY_ADDRESS || "0xb53cB636243AAD194628B88Cfcd770fFBE0cEDd8").toLowerCase();

// The public address of the site. Agent coins link back to it on chain, so it must not be a preview URL.
export const SITE_URL = (process.env.SITE_URL || "https://9box.run").replace(/\/+$/, "");

export const rpcUrl = () => process.env.RPC_URL || CHAIN.rpc;

// A deposit or a fee sweep counts once its block has this many blocks on top of it.
export const CONFIRMATIONS = Number(process.env.DEPOSIT_CONFIRMATIONS || 2);

// Percent added on top of Anthropic's price. 0 means users pay exactly what Anthropic charges.
export const markupPct = () => Math.max(0, Number(process.env.MARKUP_PCT || 0));

// Free replies for a wallet that has no credits, so anyone can check that chat is real.
// The site pays for them. FREE_REPLIES_PER_DAY caps them for everyone together; 0 turns them off.
export const FREE_PER_WALLET = 3;
export const freePerDay = () => Math.max(0, Math.floor(Number(process.env.FREE_REPLIES_PER_DAY || 0)) || 0);
// A question that could cost more than this (micro-USD) is never free.
export const FREE_MAX_MICRO = 5_000;

export const SESSION_TTL = 7 * 24 * 3600;
export const NONCE_TTL = 10 * 60;

// Per reply output cap, thinking included: bounds what one request can cost.
export const MAX_OUTPUT_TOKENS = 4096;

// Chat request limits.
export const MAX_MESSAGES = 40;
export const MAX_MESSAGE_CHARS = 20_000;
export const MAX_CHAT_BYTES = 200_000;

// Pons, the token launchpad on Robinhood Chain. Loop agents launch their coins through its launch API.
export const PONS = Object.freeze({
  api: "https://launchapi.ponsfamily.com/v1",
  site: "https://ponsfamily.com",
  factory: "0x134216dE473810945cD63d6c874e7a5c42E64ced",
  hook: "0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc",
  // The pool manager Pons pools live in (the hook's poolManager()).
  poolManager: "0x8366a39CC670B4001A1121B8F6A443A643e40951",
});

// The site's own coin, 10% of every buy on the Nine screen. Empty until it is launched.
export const NINEBOX_TOKEN = (process.env.NINEBOX_TOKEN || COIN).toLowerCase();
// Coins the people behind the site have a stake in. They are never one of the nine.
export const leaveOut = () => (process.env.NINE_LEAVE_OUT || "").toLowerCase().match(/0x[0-9a-f]{40}/g) || [];
