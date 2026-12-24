import { creditMicro, checkDeposit, DepositError } from "../_lib/deposits.js";
import { fail, handler, json, readJson, sameOrigin, sessionAddress } from "../_lib/http.js";
import { ethUsd } from "../_lib/price.js";
import { store } from "../_lib/store.js";

export const POST = handler(async (request) => {
  if (!sameOrigin(request)) return fail(403, "Add credits from this site.");
  const address = await sessionAddress(request);
  if (!address) return fail(401, "Sign in first.");
  const { txHash } = await readJson(request);
  const hash = String(txHash || "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(hash)) return fail(400, "That is not a transaction hash.");
  if (await store().depositExists(hash)) return fail(409, "This transaction was already added as credits.");

  let dep;
  try {
    dep = await checkDeposit(hash, address);
  } catch (e) {
    if (e instanceof DepositError) return json(e.status, e.pending ? { pending: true, message: e.message } : { error: e.message });
    throw e;
  }

  const usd = await ethUsd(fetch, { fresh: true });
  if (!usd) return fail(503, "The ETH price could not be read right now. Try again in a minute.");
  const credit = creditMicro(dep.valueWei, usd);
  const record = { hash, address, wei: dep.valueWei.toString(), ethUsd: usd, credit, block: Number(dep.blockNumber) };

  // One statement records the deposit and adds the credit; a second claim of the same hash changes nothing.
  const res = await store().creditDeposit(record);
  if (!res.ok) return fail(409, "This transaction was already added as credits.");
  return json(200, { credited: credit, balance: res.balance, deposit: { ...record, at: Date.now() } });
});
