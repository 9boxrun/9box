// Talks to Lighter for one wallet: finds its account, keeps the trading key, signs and sends orders.
// Everything goes straight from this browser to the exchange. 9box.run's server sees none of it.
import { hexToBytes, bytesToHex, toHex } from "viem";
import { API, TX, keyAddress, keyMessage, newKey, registerKey, signTx, withdraw } from "../shared/lighter.js";
import { sleep } from "./util.js";

// ---------- the exchange's API ----------
const KNOWN = {
  52001: "Lighter has restricted this account. It can still close positions and take money out.",
  52002: "This account has used up its trading allowance at Lighter for now.",
  21108: "Lighter does not know this browser's trading key any more. Try again to make a new one.",
};
async function call(path, form) {
  let res;
  try {
    res = await fetch(`${API}/api/v1/${path}`, { ...(form && { method: "POST", body: new URLSearchParams(form) }), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw Object.assign(new Error("Lighter could not be reached. Check your connection."), { offline: true });
  }
  if (res.status === 429 || res.status === 405) throw Object.assign(new Error("Lighter is getting too many requests from this connection. Wait a minute and try again."), { busy: true });
  const data = await res.json().catch(() => null);
  if (data?.code === 200) return data;
  // An answer without Lighter's own error is its firewall, which is also what turns away whole countries.
  if (!data?.code) throw new Error(`Lighter turned this request away (${res.status}). It does not serve every country.`);
  throw Object.assign(new Error(KNOWN[data.code] || `Lighter says: ${data.message || data.code}`), { code: data.code });
}

// The wallet's own account at Lighter, or null when it never put money in.
export async function readAccount(address) {
  const d = await call(`account?by=l1_address&value=${address}`).catch((e) => {
    if (e.code === 21100) return null;
    throw e;
  });
  const a = d?.accounts?.find((x) => x.account_type === 0);
  if (!a) return null;
  return {
    id: a.index,
    value: Number(a.total_asset_value), // money in, plus or minus what the positions have made
    cash: Number(a.collateral),
    free: Math.max(0, Number(a.available_balance)),
    // What each market is set to, of 10,000, for the markets this account has touched.
    margins: new Map(a.positions.map((p) => [p.market_id, Math.round(Number(p.initial_margin_fraction) * 100)])),
    positions: a.positions.filter((p) => Number(p.position) > 0).map((p) => ({
      id: p.market_id, symbol: p.symbol, short: p.sign < 0, size: Number(p.position), entry: Number(p.avg_entry_price), usd: Number(p.position_value),
      pnl: Number(p.unrealized_pnl), liquidation: Number(p.liquidation_price), stops: p.pending_order_count + p.position_tied_order_count, isolated: p.margin_mode === 1,
    })),
  };
}

// ---------- the key, kept in this browser ----------
// IndexedDB holds it encrypted with a key that the browser will use but never hand out.
function table(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("9box-keys", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction("keys", mode);
      const r = run(t.objectStore("keys"));
      t.oncomplete = () => (open.result.close(), resolve(r.result));
      t.onerror = () => (open.result.close(), reject(t.error));
    };
  });
}
async function save(address, { secret, slot, account }) {
  const lock = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, lock, hexToBytes(secret));
  await table("readwrite", (s) => s.put({ lock, iv, box, slot, account }, address.toLowerCase()));
}
async function load(address) {
  const r = await table("readonly", (s) => s.get(address.toLowerCase())).catch(() => null);
  if (!r) return null;
  const secret = await crypto.subtle.decrypt({ name: "AES-GCM", iv: r.iv }, r.lock, r.box).then((b) => bytesToHex(new Uint8Array(b)), () => null);
  return secret && { secret, slot: r.slot, account: r.account };
}
export const forget = (address) => table("readwrite", (s) => s.delete(address.toLowerCase()));

const FIRST = 99; // Lighter keeps 0 to 3 and 157 for its own apps
const LAST = 156;
const nonceOf = async (at) => (await call(`nextNonce?account_index=${at.account}&api_key_index=${at.slot}`)).nonce;

// The key this browser trades with. The first time it is made here and the wallet approves it with one message.
export async function traderKey({ provider, address, account, say }) {
  const { api_keys: keys = [] } = await call(`apikeys?account_index=${account}&api_key_index=255`).catch((e) => {
    if (e.code) return {}; // an account without any key
    throw e;
  });
  const own = await load(address);
  const known = (k) => keys.some((x) => x.api_key_index === k.slot && x.public_key.toLowerCase() === keyAddress(k.secret));
  if (own?.account === account && known(own)) return own;
  const taken = new Set(keys.map((k) => k.api_key_index));
  let slot = FIRST;
  while (taken.has(slot)) slot++; // someone else's key is never replaced
  if (slot > LAST) throw new Error("This Lighter account has no room for another trading key. Remove one at Lighter first.");
  const key = { secret: newKey(), slot, account };
  const tx = await registerKey(key.secret, key, await nonceOf(key));
  say("Approve the trading key in your wallet. This is a message, not a payment.");
  tx.info.L1Sig = await provider.request({ method: "personal_sign", params: [toHex(keyMessage(tx.info)), address] });
  await save(address, key);
  await call("sendTx", { tx_type: tx.type, tx_info: JSON.stringify(tx.info) });
  say("Waiting for Lighter to accept the key.");
  for (let i = 0; i < 20; i++) {
    await sleep(1500);
    const r = await call(`apikeys?account_index=${account}&api_key_index=${slot}`).catch((e) => {
      if (e.code) return {};
      throw e;
    });
    if (r.api_keys?.some((x) => x.public_key.toLowerCase() === keyAddress(key.secret))) return key;
  }
  throw new Error("Lighter has not confirmed the key yet. Try again in a minute.");
}

// ---------- sending ----------
// Signs a list of [type, fields] and sends it as one batch. Lighter runs them in this order, and each
// one goes through or fails on its own, so the caller looks at the account afterwards.
export async function sendAll(key, list) {
  const first = await nonceOf(key);
  const txs = [];
  for (const [i, [type, fields]] of list.entries()) txs.push(await signTx(key.secret, type, fields, { nonce: first + i }));
  await call("sendTxBatch", { tx_types: JSON.stringify(txs.map((t) => t.type)), tx_infos: JSON.stringify(txs.map((t) => JSON.stringify(t.info))) });
  return txs.map((t) => t.hash);
}

export async function takeOut(key, usdg) {
  const tx = await signTx(key.secret, TX.withdraw, withdraw(key, usdg), { nonce: await nonceOf(key) });
  await call("sendTx", { tx_type: tx.type, tx_info: JSON.stringify(tx.info) });
  return tx.hash;
}

// Reads the account until `done` says so, or gives up and returns the last look.
export async function watch(address, done, { every = 1500, times = 10 } = {}) {
  let a = null;
  for (let i = 0; i < times; i++) {
    await sleep(every);
    a = await readAccount(address).catch(() => a);
    if (a && done(a)) return { account: a, done: true };
  }
  return { account: a, done: false };
}
