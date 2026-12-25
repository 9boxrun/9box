// Fetches a coin's logo and re-encodes it as a small WebP, so visitors' browsers never contact
// the hosts that coin creators picked, and only real raster images get through.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import sharp from "sharp";

const MAX_BYTES = 6_000_000;
// Any of these can serve a file by its IPFS address; what comes back first is used. The last one is Pons's own.
const GATEWAYS = ["https://ipfs.filebase.io/ipfs/", "https://magic.decentralized-content.com/ipfs/", "https://gateway.pinata.cloud/ipfs/", "https://4everland.io/ipfs/", "https://dbk-vercel.vercel.app/api/ipfs/content/"];

// Every place to look for a logo. An https link to a public gateway is an IPFS address too, and gateways come and go.
export function placesOf(address) {
  const cid = /^ipfs:\/\/([A-Za-z0-9]{40,80})$/.exec(address)?.[1] || /^https:\/\/[^/]+\/ipfs\/([A-Za-z0-9]{40,80})\/?$/.exec(address)?.[1] || /^https:\/\/([a-z0-9]{50,80})\.ipfs\.[^/]+\/?$/.exec(address)?.[1];
  return [...new Set([...(address.startsWith("https:") ? [address] : []), ...(cid ? GATEWAYS.map((g) => g + cid) : [])])];
}

// True for addresses on the public internet.
export function isPublicIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19)));
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPublicIp(v.slice(7));
  return /^[23]/.test(v); // global unicast only
}

async function checkHost(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.port || u.username || isIP(u.hostname.replace(/^\[|\]$/g, ""))) throw new Error("host refused");
  const found = await lookup(u.hostname, { all: true });
  if (!found.length || found.some((f) => !isPublicIp(f.address))) throw new Error("host refused");
}

async function download(url, hops = 2) {
  await checkHost(url);
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(9_000), headers: { accept: "image/*", "user-agent": "9box.run/1.0" } });
  if (res.status >= 300 && res.status < 400 && hops > 0) return download(new URL(res.headers.get("location"), url).href, hops - 1);
  if (!res.ok || Number(res.headers.get("content-length") || 0) > MAX_BYTES) throw new Error(`logo ${res.status}`);
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("logo too large");
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

const encode = (bytes) =>
  sharp(bytes, { limitInputPixels: 40_000_000, animated: false }).resize(128, 128, { fit: "cover" }).webp({ quality: 82 }).toBuffer();

export async function logoImage(address) {
  const once = () => Promise.any(placesOf(address).map(async (u) => encode(await download(u))));
  return once().catch(async () => {
    await new Promise((r) => setTimeout(r, 1_500));
    return once();
  });
}

// The marks of the companies, coins and goods that perp markets follow are small SVGs from one host.
export async function marketLogo(path) {
  const svg = await download(`https://s3-symbol-logo.tradingview.com/${path}--big.svg`);
  return sharp(svg, { density: 512 }).resize(128, 128, { fit: "cover" }).webp({ quality: 86 }).toBuffer();
}
