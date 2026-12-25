// Signs orders for Lighter, the perp exchange on Robinhood Chain, without its 8 MB signer program.
//
// Lighter accepts ordinary secp256k1 keys: a transaction is hashed with Poseidon2 over the
// Goldilocks field, and the 40 byte hash is signed like a wallet message. This file is that hash
// and the four transactions the app needs. The tests hash real transactions of the exchange and
// compare. Format: github.com/elliottech/lighter-go, types/txtypes.
import { bytesToHex, concat, hexToBytes, keccak256, stringToBytes } from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";

export const API = "https://api.rh.lighter.xyz";
export const CHAIN = 466324; // Lighter on Robinhood Chain, not the chain's own id
export const LIGHTER = "0x94bAB9693Ba2f6358507eFfcbd372b0660AFfF9d"; // its contract on Robinhood Chain
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"; // the dollar it counts in, 6 decimals
export const USDG_ID = 3;
export const TX = Object.freeze({ withdraw: 13, order: 14, leverage: 20, key: 54 });

// ---------- Poseidon2, width 12, over p = 2^64 - 2^32 + 1 ----------
const P = 0xffffffff00000001n;
const ROUND = [
  [15492826721047263190n, 11728330187201910315n, 8836021247773420868n, 16777404051263952451n, 5510875212538051896n, 6173089941271892285n, 2927757366422211339n, 10340958981325008808n, 8541987352684552425n, 9739599543776434497n, 15073950188101532019n, 12084856431752384512n],
  [4584713381960671270n, 8807052963476652830n, 54136601502601741n, 4872702333905478703n, 5551030319979516287n, 12889366755535460989n, 16329242193178844328n, 412018088475211848n, 10505784623379650541n, 9758812378619434837n, 7421979329386275117n, 375240370024755551n],
  [3331431125640721931n, 15684937309956309981n, 578521833432107983n, 14379242000670861838n, 17922409828154900976n, 8153494278429192257n, 15904673920630731971n, 11217863998460634216n, 3301540195510742136n, 9937973023749922003n, 3059102938155026419n, 1895288289490976132n],
  [5580912693628927540n, 10064804080494788323n, 9582481583369602410n, 10186259561546797986n, 247426333829703916n, 13193193905461376067n, 6386232593701758044n, 17954717245501896472n, 1531720443376282699n, 2455761864255501970n, 11234429217864304495n, 4746959618548874102n],
  [13571697342473846203n, 17477857865056504753n, 15963032953523553760n, 16033593225279635898n, 14252634232868282405n, 8219748254835277737n, 7459165569491914711n, 15855939513193752003n, 16788866461340278896n, 7102224659693946577n, 3024718005636976471n, 13695468978618890430n],
  [8214202050877825436n, 2670727992739346204n, 16259532062589659211n, 11869922396257088411n, 3179482916972760137n, 13525476046633427808n, 3217337278042947412n, 14494689598654046340n, 15837379330312175383n, 8029037639801151344n, 2153456285263517937n, 8301106462311849241n],
  [13294194396455217955n, 17394768489610594315n, 12847609130464867455n, 14015739446356528640n, 5879251655839607853n, 9747000124977436185n, 8950393546890284269n, 10765765936405694368n, 14695323910334139959n, 16366254691123000864n, 15292774414889043182n, 10910394433429313384n],
  [17253424460214596184n, 3442854447664030446n, 3005570425335613727n, 10859158614900201063n, 9763230642109343539n, 6647722546511515039n, 909012944955815706n, 18101204076790399111n, 11588128829349125809n, 15863878496612806566n, 5201119062417750399n, 176665553780565743n],
];
const INNER = [
  11921381764981422944n, 10318423381711320787n, 8291411502347000766n, 229948027109387563n, 9152521390190983261n, 7129306032690285515n, 15395989607365232011n, 8641397269074305925n, 17256848792241043600n, 6046475228902245682n, 12041608676381094092n,
  12785542378683951657n, 14546032085337914034n, 3304199118235116851n, 16499627707072547655n, 10386478025625759321n, 13475579315436919170n, 16042710511297532028n, 1411266850385657080n, 9024840976168649958n, 14047056970978379368n, 838728605080212101n,
];
const DIAG = [
  0xc3b6c08e23ba9300n, 0xd84b5de94a324fb6n, 0x0d0c371c5b35b84fn, 0x7964f570e7188037n, 0x5daf18bbd996604bn, 0x6743bc47b9595257n,
  0x5528b9362c59bb70n, 0xac45e25b7127b68bn, 0xa2077d7dfbb606b5n, 0xf3faac6faee378aen, 0x0c6388b51545e883n, 0xd27dbb6944917b60n,
];
const pow7 = (x) => {
  const x2 = (x * x) % P;
  const x3 = (x2 * x) % P;
  return (((x3 * x3) % P) * x) % P;
};
function outer(s) {
  for (let i = 0; i < 12; i += 4) {
    const [a, b, c, d] = s.slice(i, i + 4);
    const all = a + b + c + d;
    s[i] = all + a + b + b;
    s[i + 1] = all + b + c + c;
    s[i + 2] = all + c + d + d;
    s[i + 3] = all + d + a + a;
  }
  const sums = [0, 1, 2, 3].map((i) => s[i] + s[i + 4] + s[i + 8]);
  for (let i = 0; i < 12; i++) s[i] = (s[i] + sums[i % 4]) % P;
}
function permute(s) {
  const full = (r) => {
    for (let i = 0; i < 12; i++) s[i] = pow7((s[i] + ROUND[r][i]) % P);
    outer(s);
  };
  outer(s);
  for (let r = 0; r < 4; r++) full(r);
  for (const c of INNER) {
    s[0] = pow7((s[0] + c) % P);
    const sum = s.reduce((a, b) => a + b, 0n);
    for (let i = 0; i < 12; i++) s[i] = (sum + s[i] * DIAG[i]) % P;
  }
  for (let r = 4; r < 8; r++) full(r);
}
// Five field elements, written as 40 little endian bytes.
export function poseidon(values) {
  const s = Array(12).fill(0n);
  const list = values.map((v) => ((BigInt(v) % P) + P) % P);
  for (let i = 0; i < list.length; i += 8) {
    list.slice(i, i + 8).forEach((v, j) => (s[j] = v));
    permute(s);
  }
  const out = new Uint8Array(40);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 5; i++) view.setBigUint64(i * 8, s[i], true);
  return out;
}

// ---------- the transactions ----------
const limbs = (pub) => [...Array.from({ length: 8 }, (_, i) => new DataView(Uint8Array.from(pub).buffer).getUint32(29 - 4 * i)), pub[0] === 3 ? 1 : 0];
const FIELDS = {
  [TX.order]: (t) => [t.AccountIndex, t.ApiKeyIndex, t.MarketIndex, t.ClientOrderIndex, t.BaseAmount, t.Price, t.IsAsk, t.Type, t.TimeInForce, t.ReduceOnly, t.TriggerPrice, t.OrderExpiry],
  [TX.leverage]: (t) => [t.AccountIndex, t.ApiKeyIndex, t.MarketIndex, t.InitialMarginFraction, t.MarginMode],
  [TX.withdraw]: (t) => [t.FromAccountIndex, t.ApiKeyIndex, t.AssetIndex, t.RouteType, BigInt(t.Amount) & 0xffffffffn, BigInt(t.Amount) >> 32n],
  [TX.key]: (t) => [t.AccountIndex, t.ApiKeyIndex, ...limbs(t.PubKey)],
};
export const hashTx = (type, t, chain = CHAIN) => poseidon([chain, type, t.Nonce, t.ExpiredAt, ...FIELDS[type](t)]);

const base64 = (bytes) => btoa(String.fromCharCode(...bytes));
// r and s of a wallet style signature. Lighter takes them without the recovery byte.
async function rs(secret, message) {
  const head = stringToBytes(`\x19Ethereum Signed Message:\n${message.length}`);
  const { r, s } = await sign({ hash: keccak256(concat([head, message])), privateKey: secret });
  return hexToBytes(concat([r, s]));
}

// Returns what the exchange's sendTx takes: the type, the signed JSON and the hash to look it up by.
export async function signTx(secret, type, fields, { nonce, now = Date.now() }) {
  const t = { ...fields, ExpiredAt: now + 599_000, Nonce: nonce };
  const hash = hashTx(type, t);
  return { type, info: { ...t, Sig: base64(await rs(secret, hash)), L2TxAttributes: null }, hash: bytesToHex(hash).slice(2) };
}

// `at` is { account, slot }: the Lighter account and the place its key sits in.
// kind 1 is a market order, which never rests in the book; kind 2 is a stop loss.
export const order = (at, { market, id, base, price, sell, reduce, kind = 1, trigger = 0, expiry = 0 }) => ({
  AccountIndex: at.account, ApiKeyIndex: at.slot, MarketIndex: market, ClientOrderIndex: id, BaseAmount: base, Price: price, IsAsk: sell ? 1 : 0,
  Type: kind, TimeInForce: 0, ReduceOnly: reduce ? 1 : 0, TriggerPrice: trigger, OrderExpiry: expiry,
});
export const leverage = (at, { market, fraction }) => ({ AccountIndex: at.account, ApiKeyIndex: at.slot, MarketIndex: market, InitialMarginFraction: fraction, MarginMode: 0 });
// Goes to the wallet that owns the account and nowhere else: that is the exchange's rule for this type.
export const withdraw = (at, amount) => ({ FromAccountIndex: at.account, ApiKeyIndex: at.slot, AssetIndex: USDG_ID, RouteType: 0, Amount: amount });

// ---------- the key ----------
export const newKey = generatePrivateKey;
const uncompressed = (secret) => hexToBytes(privateKeyToAccount(secret).publicKey);
export function publicKey(secret) {
  const k = uncompressed(secret);
  return Uint8Array.from([k[64] & 1 ? 3 : 2, ...k.slice(1, 33)]);
}
// Lighter shows a key as an address made from it.
export const keyAddress = (secret) => `0x${keccak256(concat([stringToBytes("LIGHTER_RH_ECDSA_V1"), uncompressed(secret).slice(1)])).slice(-40)}`;

const long = (v) => `0x${BigInt(v).toString(16).padStart(16, "0")}`;
// The one message the owner's wallet signs to let this key trade.
export const keyMessage = (t) => `Register Lighter Account\n\npubkey: ${bytesToHex(Uint8Array.from(t.PubKey))}\nnonce: ${long(t.Nonce)}\naccount index: ${long(t.AccountIndex)}\napi key index: ${long(t.ApiKeyIndex)}\nexpired at: ${long(t.ExpiredAt)}\nchainId: ${long(CHAIN)}`;
export const registerKey = (secret, at, nonce, now) => signTx(secret, TX.key, { AccountIndex: at.account, ApiKeyIndex: at.slot, PubKey: [...publicKey(secret)], L1Sig: "" }, { nonce, now });
