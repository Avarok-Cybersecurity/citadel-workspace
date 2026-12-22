/**
 * Message encryption for Web Push (RFC 8291), in the aes128gcm content coding (RFC 8188), on
 * WebCrypto alone. One record, so the whole body is: salt (16) | rs (4) | idlen (1) | keyid
 * (the application server's ephemeral public key, 65) | AES-128-GCM(plaintext | 0x02).
 *
 * The ephemeral key pair and the salt are inputs, not drawn here: `ephemeral()` (web-push-notify)
 * draws them per message; the RFC's Appendix A test vector passes its own.
 */
import { toBase64url } from "../sign-in-code.mjs";

const enc = new TextEncoder();
/** RFC 8188 record size. The body is one record; anything at or over this is refused. */
export const RECORD_SIZE = 4096;
const SALT_BYTES = 16;
const P256_POINT_BYTES = 65;
const AUTH_SECRET_BYTES = 16;
/** AES-GCM tag (16) and the padding delimiter (1) in the one record. */
const RECORD_OVERHEAD = 17;
/** The header in front of the record: salt, rs (4), idlen (1) and the key id. */
const HEADER_BYTES = SALT_BYTES + 4 + 1 + P256_POINT_BYTES;
/**
 * The largest plaintext a push may carry: the whole body, header included, is at most 4096
 * octets, which leaves 3993 (RFC 8291 §4). Push services refuse a larger body.
 */
export const MAX_PLAINTEXT_BYTES = RECORD_SIZE - HEADER_BYTES - RECORD_OVERHEAD;

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(subtle, salt, ikm, info, bytes) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

function requireLength(name, bytes, length) {
  // isView, not instanceof: bytes from another realm (an RPC, a test harness) are still bytes.
  if (!ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1 || bytes.length !== length) throw new Error(`${name} is ${length} bytes`);
}

/** The uncompressed point (0x04 | x | y) as a public JWK's x and y. */
export function pointToJwk(point) {
  requireLength("a P-256 public key", point, P256_POINT_BYTES);
  if (point[0] !== 0x04) throw new Error("a P-256 public key is an uncompressed point");
  return { kty: "EC", crv: "P-256", x: toBase64url(point.slice(1, 33)), y: toBase64url(point.slice(33)) };
}

/**
 * The aes128gcm body for `plaintext`, readable only by the subscription whose keys are
 * `uaPublic` (p256dh) and `authSecret` (auth).
 *
 * `serverKeys` is `{ privateKey: CryptoKey (ECDH P-256), publicKey: Uint8Array(65) }`.
 */
export async function encrypt({ subtle, plaintext, uaPublic, authSecret, serverKeys, salt }) {
  requireLength("the salt", salt, SALT_BYTES);
  requireLength("the auth secret", authSecret, AUTH_SECRET_BYTES);
  requireLength("the server's public key", serverKeys.publicKey, P256_POINT_BYTES);
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error(`a push message is at most ${MAX_PLAINTEXT_BYTES} bytes`);
  const uaKey = await subtle.importKey("jwk", pointToJwk(uaPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: uaKey }, serverKeys.privateKey, 256));

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, serverKeys.publicKey);
  const ikm = await hkdf(subtle, authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(subtle, salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(subtle, salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aes = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const record = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plaintext, Uint8Array.of(0x02))));

  const header = new Uint8Array(SALT_BYTES + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(SALT_BYTES, RECORD_SIZE);
  header[SALT_BYTES + 4] = P256_POINT_BYTES;
  return concat(header, serverKeys.publicKey, record);
}
