// Puts the $9BOX coin on the site: node scripts/set-coin.mjs <address> <buy link> [--check]
// It writes shared/coin.js only if the address is a Pons coin paired with ETH that can be bought and sold right now.
import { readFileSync, writeFileSync } from "node:fs";
import { parseAbi } from "viem";
import { HOLD } from "../shared/basket.js";
import { chain, describe } from "../api/_lib/market.js";
import { quotes } from "../api/_lib/nine.js";

const [address = "", buy = ""] = process.argv.slice(2).filter((a) => a !== "--check");
const stop = (why) => {
  console.error(`Not written. ${why}`);
  process.exit(1);
};
if (!/^0x[0-9a-fA-F]{40}$/.test(address)) stop("The address must be 0x and 40 characters.");
if (buy && !(URL.canParse(buy) && new URL(buy).protocol === "https:")) stop("The buy link must start with https://");
const token = address.toLowerCase();
const client = chain();
const abi = parseAbi(["function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)"]);
const coin = await describe(token, { client }).catch((e) => stop(e.message));
const [decimals, supply] = await Promise.all(["decimals", "totalSupply"].map((functionName) => client.readContract({ address: token, abi, functionName })));
if (decimals !== 18) stop(`The coin has ${decimals} decimals, not 18.`);
const wei = 10n ** 16n;
const [out] = await quotes(client, [{ token, hook: coin.hook, amount: wei }]);
if (!out) stop("Its pool can't fill a 0.01 ETH buy right now.");
const [back] = await quotes(client, [{ token, hook: coin.hook, amount: out, sell: true }]);
if (!back) stop("Its pool can't fill a sell right now.");

const units = (v) => Number(v / 10n ** 18n).toLocaleString("en-US");
console.log(`${coin.name} ($${coin.symbol}), supply ${units(supply)}`);
console.log(`0.01 ETH buys ${units(out)}; selling it straight back loses ${(100 - (Number(back) / Number(wei)) * 100).toFixed(1)}%`);
console.log(`Holding ${units(HOLD)} costs about ${(Number(HOLD) / Number(out) / 100).toFixed(6)} ETH`);
if (!/9box/i.test(coin.symbol + coin.name)) console.log("LOOK: neither its symbol nor its name says 9BOX.");
if (buy && !buy.toLowerCase().includes(token)) console.log(`LOOK: the buy link on ${new URL(buy).host} does not contain this address.`);
if (process.argv.includes("--check")) process.exit(0);

const file = new URL("../shared/coin.js", import.meta.url);
writeFileSync(file, readFileSync(file, "utf8").replace(/COIN = ".*?"/, () => `COIN = "${token}"`).replace(/BUY = ".*?"/, () => `BUY = ${JSON.stringify(buy)}`));
console.log("Written to shared/coin.js");
process.exit(0);
