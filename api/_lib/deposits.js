// Verifies an ETH transfer to the treasury on Robinhood Chain, straight from the chain.
import { CHAIN, CONFIRMATIONS, TREASURY } from "./config.js";
import { publicClient } from "./chainClient.js";

export class DepositError extends Error {
  constructor(status, message, pending = false) {
    super(message);
    this.status = status;
    this.pending = pending;
  }
}

export async function checkDeposit(hash, from, client = publicClient()) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new DepositError(400, "That is not a transaction hash.");
  let tx;
  try {
    tx = await client.getTransaction({ hash });
  } catch (e) {
    if (e?.name === "TransactionNotFoundError") throw new DepositError(202, "Not on chain yet.", true);
    throw new DepositError(502, "Robinhood Chain could not be reached. Try again.");
  }
  if (tx.chainId != null && Number(tx.chainId) !== CHAIN.id) throw new DepositError(400, "This transaction is not on Robinhood Chain.");
  if (!tx.to || tx.to.toLowerCase() !== TREASURY) throw new DepositError(400, "This transaction did not pay 9box.run.");
  if (tx.from.toLowerCase() !== from.toLowerCase()) throw new DepositError(403, "This transaction was sent from a different wallet.");
  if (tx.value <= 0n) throw new DepositError(400, "This transaction sent no ETH.");
  if (tx.blockNumber == null) throw new DepositError(202, "Waiting for the transaction to be included.", true);

  const [receipt, head] = await Promise.all([
    client.getTransactionReceipt({ hash }).catch(() => null),
    client.getBlockNumber({ cacheTime: 0 }),
  ]);
  if (!receipt) throw new DepositError(202, "Waiting for the receipt.", true);
  if (receipt.status !== "success") throw new DepositError(400, "This transaction failed on chain, so no ETH arrived.");
  if (head - receipt.blockNumber < BigInt(CONFIRMATIONS)) throw new DepositError(202, "Waiting for confirmations.", true);

  return { valueWei: tx.value, blockNumber: receipt.blockNumber };
}

// wei * (USD per ETH) -> micro-USD, rounded down.
export function creditMicro(valueWei, usdPerEth) {
  const microPerEth = BigInt(Math.floor(usdPerEth * 1e6));
  return Number((valueWei * microPerEth) / 10n ** 18n);
}
