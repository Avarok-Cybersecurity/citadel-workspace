/**
 * The browser's half of Web Push, for the tests: a subscription (`PushSubscription.toJSON()`'s
 * shape) with real keys, and RFC 8291 decryption of what the object sent to it, so a test reads
 * the notice the device would read rather than trusting the sender.
 */
import { fromBase64url, toBase64url } from "../control/sign-in-code.mjs";

const subtle = crypto.subtle;
const enc = new TextEncoder();

/** A device: its subscription JSON and the private key and auth secret only the browser holds. */
export async function browserSubscription(endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`) {
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const publicKey = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { json: { endpoint, expirationTime: null, keys: { p256dh: toBase64url(publicKey), auth: toBase64url(auth) } }, privateKey: pair.privateKey, publicKey, auth };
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
