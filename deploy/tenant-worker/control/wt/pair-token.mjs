/**
 * What the Worker mints for a datagram pair on a relay's WebTransport edge: the pairing token
 * (deploy/wt-edge/src/pair_token.rs is the reader, and its tests/fixtures/pair-token.json the vector
 * this reproduces) and the pair's id. Pure apart from the hashing.
 *
 * Token, hex: version (1) || pair id (16) || side (1) || expires, Unix seconds (8) || workspace tag
 * (12) || byte-rate ceiling (4) || MAC (32), integers big endian. The MAC is HMAC-SHA256 over the
 * relay's id, a zero byte and the 42-byte body, under HMAC-SHA256(edge secret, TOKEN_LABEL).
 *
 * Pair id: the first 16 bytes of HMAC-SHA256 under HMAC-SHA256(edge secret, PAIR_ID_LABEL), a key
 * of its own, over the tenant, the two members in the kernel's order and the nonce, each as a
 * 4-byte big-endian length and its UTF-8 bytes, so no boundary can move. Nothing is stored: only
 * the two members it names can be given a seat in it (pairs.mjs).
 */
const VERSION = 1;
const TOKEN_LABEL = "citadel-wt-edge pair token v1";
const PAIR_ID_LABEL = "citadel-wt-edge pair id v1";
const RELAY_ID = /^[a-z0-9]{1,20}$/;
const utf8 = new TextEncoder();
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

async function hmac(key, data) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

const derived = (edgeSecret, label) => hmac(utf8.encode(edgeSecret), utf8.encode(label));

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function fixed(name, value, length) {
  if (!(value instanceof Uint8Array) || value.length !== length) throw new Error(`a pairing token's ${name} is ${length} bytes`);
  return value;
}

/** The token, as lowercase hex, for `side` (0 or 1) of `pair` on relay `relayId`. */
export async function mintPairToken({ edgeSecret, relayId, pair, side, expires, tag, bytesPerSecond }) {
  if (!RELAY_ID.test(relayId)) throw new Error("a pairing token's relay id is an inventory id");
  if (side !== 0 && side !== 1) throw new Error("a pairing token's side is 0 or 1");
  if (!Number.isSafeInteger(expires) || expires < 0) throw new Error("a pairing token's expiry is Unix seconds");
  if (!Number.isInteger(bytesPerSecond) || bytesPerSecond < 1 || bytesPerSecond > 0xffffffff) throw new Error("a pairing token's rate is 1 to 2^32-1 bytes a second");
  const body = new Uint8Array(42);
  const view = new DataView(body.buffer);
  body[0] = VERSION;
  body.set(fixed("pair", pair, 16), 1);
  body[17] = side;
  view.setBigUint64(18, BigInt(expires));
  body.set(fixed("tag", tag, 12), 26);
  view.setUint32(38, bytesPerSecond);
  const mac = await hmac(await derived(edgeSecret, TOKEN_LABEL), concat([utf8.encode(relayId), new Uint8Array([0]), body]));
  return hex(concat([body, mac]));
}

function field(text) {
  const bytes = utf8.encode(text);
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, bytes.length);
  return concat([length, bytes]);
}

/** The 16-byte id of the pair `first` and `second` (in the kernel's order) make with `nonce`. */
export async function pairId({ edgeSecret, tenantId, first, second, nonce }) {
  const mac = await hmac(await derived(edgeSecret, PAIR_ID_LABEL), concat([tenantId, first, second, nonce].map(field)));
  return mac.slice(0, 16);
}
