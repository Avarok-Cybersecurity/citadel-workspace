/**
 * The device's half of Web Push, for the tests: a subscription (`PushSubscription.toJSON()`'s
 * shape) with real keys and a real wake key, RFC 8291 decryption of what the object sent to it,
 * and the wake seal opened, so a test reads the notice the device would read rather than
 * trusting the sender.
 */
import "../../../citadel-workspaces/public/wake-seal/wake-seal.js";
import wakeSealWasm from "../../../citadel-workspaces/public/wake-seal/wake_seal.wasm";
import { fromBase64url, toBase64url } from "../control/sign-in-code.mjs";

/** The service worker's half of the inner layer: the same loader and binary it runs. */
export const deviceSeal = () => globalThis.CitadelWakeSeal.instantiate(wakeSealWasm);

const subtle = crypto.subtle;
const enc = new TextEncoder();

/**
 * A device: its subscription JSON with its ML-KEM-768 wake key beside it, and what only the device
 * holds: the P-256 private key and auth secret (its browser's), and the wake secret key (its
 * service worker's).
 */
export async function browserSubscription(endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`) {
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const publicKey = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const seal = await deviceSeal();
  const wake = seal.keypair(crypto.getRandomValues(new Uint8Array(seal.KEYGEN_RANDOM_LEN)));
  const json = { endpoint, expirationTime: null, keys: { p256dh: toBase64url(publicKey), auth: toBase64url(auth) }, wakeKey: toBase64url(wake.publicKey) };
  return { json, privateKey: pair.privateKey, publicKey, auth, wakeSecret: wake.secretKey };
}

/** What the device's service worker reads from a push: the browser's P-256 layer off, then the seal opened. */
export async function deviceOpen(device, body) {
  return (await deviceSeal()).open(device.wakeSecret, await browserDecrypt(device, body));
}

/**
 * A stand-in for the kernel's signed MailboxCatchUp for `upTo` (kernel::mailbox::catch_up): the
 * object never reads it, only stores and seals it, so any bytes of the real length that name the
 * cursor tell one apart from another. The real signature is checked where it is read, in the
 * service worker's tests.
 */
export function catchUp(upTo) {
  const notice = new Uint8Array(2_500);
  notice.set([2, 1, 3]);
  new DataView(notice.buffer).setBigUint64(3, upTo);
  return notice;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** The plaintext of an aes128gcm push body, as the device's browser recovers it. */
export async function browserDecrypt(device, body) {
  const bytes = new Uint8Array(body);
  const salt = bytes.slice(0, 16);
  const idlen = bytes[20];
  const asPublic = bytes.slice(21, 21 + idlen);
  const asKey = await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: asKey }, device.privateKey, 256));
  const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...device.publicKey, ...asPublic]);
  const ikm = await hkdf(device.auth, ecdh, info, 32);
  const cek = await subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const padded = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv }, cek, bytes.slice(21 + idlen)));
  if (padded[padded.length - 1] !== 0x02) throw new Error("not a final record");
  return padded.slice(0, -1);
}

/** The VAPID public key (k=) a push names, for comparing with the deployment's. */
export const vapidKeyOf = (authorization) => authorization.match(/, k=([A-Za-z0-9_-]+)$/)?.[1] ?? null;

export { fromBase64url };
