import { freeLeft } from "./_lib/free.js";
import { fail, handler, json, sessionAddress } from "./_lib/http.js";
import { store } from "./_lib/store.js";

export const GET = handler(async (request) => {
  const address = await sessionAddress(request);
  if (!address) return fail(401, "Not signed in.");
  const [balance, deposits, usage, free] = await Promise.all([store().balance(address), store().deposits(address, 10), store().usage({ key: address }, 14), freeLeft(address)]);
  return json(200, { address, balance, deposits, usage, free });
});
