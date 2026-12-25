// Sends one transaction from the visitor's own wallet and waits until it is on chain.
import { formatEther, toHex } from "viem";
import { sleep } from "./util.js";

// An ETH amount without needless zeros.
export const eth = (wei) => String(Number(Number(formatEther(wei)).toPrecision(4)));

async function landed(provider, hash) {
  for (let i = 0; i < 90; i++) {
    const r = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null);
    if (r) return r;
    await sleep(1000);
  }
  return null;
}

// Checks the ETH balance, tries the transaction out, asks for a signature and waits for the receipt.
// `what` names the step in the messages, like "this buy".
export async function sendTx(provider, from, tx, say, { what = "this buy", ask = "Confirm the buy in your wallet." } = {}) {
  const call = { from, to: tx.to, data: tx.data, value: toHex(tx.value || 0n) };
  const have = BigInt(await provider.request({ method: "eth_getBalance", params: [from, "latest"] }));
  if (have <= (tx.value || 0n)) throw new Error(`This wallet holds ${eth(have)} ETH on Robinhood Chain, which is not enough for ${what} and its network fee.`);
  let gas;
  try {
    gas = BigInt(await provider.request({ method: "eth_estimateGas", params: [call] }));
  } catch (e) {
    if (e?.code === 4001) throw e;
    throw new Error(`A test run of ${what} failed, so nothing was sent. Prices may have moved. Try again.`);
  }
  say(ask);
  const hash = await provider.request({ method: "eth_sendTransaction", params: [{ ...call, gas: toHex((gas * 13n) / 10n) }] });
  say("Sent. Waiting for Robinhood Chain to confirm it.");
  const receipt = await landed(provider, hash);
  if (!receipt) throw new Error("Not confirmed yet. Look the transaction up in your wallet before you try again.");
  if (BigInt(receipt.status) !== 1n) throw new Error(`Robinhood Chain turned ${what} down. Nothing left your wallet apart from the network fee.`);
  return { hash, receipt };
}
