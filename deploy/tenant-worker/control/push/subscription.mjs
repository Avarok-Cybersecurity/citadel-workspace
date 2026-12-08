/**
 * A browser's push subscription, as a device hands it in (`PushSubscription.toJSON()`): checked
 * before it is stored, because the endpoint is a URL the object will later POST to.
 *
 * Only the push services browsers actually use are accepted. Anything else would make the object
 * a request forwarder for whoever registers (CWE-918): an https URL alone is not enough.
 */
import { exactBytes } from "../sign-in-code.mjs";

/** Hosts of the push services of Chromium (FCM), Firefox (autopush), Safari (Apple) and Edge (WNS). */
export const PUSH_SERVICE_HOSTS = Object.freeze([
  { exact: "fcm.googleapis.com" },
  { exact: "updates.push.services.mozilla.com" },
  { exact: "web.push.apple.com" },
  { suffix: ".push.apple.com" },
  { suffix: ".notify.windows.com" },
]);
/** Endpoints are opaque tokens; the longest seen in practice is well under this. */
export const MAX_ENDPOINT_LENGTH = 1024;
/** A device id the client chose: opaque, bounded, URL-safe. */
const DEVICE_ID_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;

const isPushHost = (host) => PUSH_SERVICE_HOSTS.some((h) => (h.exact ? host === h.exact : host.endsWith(h.suffix)));

/** Why `deviceId` is unusable, or null. */
export const deviceIdRefusal = (deviceId) => (typeof deviceId === "string" && DEVICE_ID_SHAPE.test(deviceId) ? null : "a device id is 16 to 64 base64url characters");

/** An encoded ML-KEM-768 public key (FIPS 203). */
export const WAKE_KEY_LENGTH = 1184;

/**
 * `{ endpoint, p256dh: Uint8Array(65), auth: Uint8Array(16), wakeKey: Uint8Array(1184) }` from a
 * subscription's JSON with the device's wake key beside it (`wakeKey`), or `{ refused: "<why>" }`.
 * Whether the wake key is a valid ML-KEM-768 key is the seal's to say (wake-seal.mjs); a
 * subscription without one is refused here: there is no plaintext notice to fall back to.
 */
export function parseSubscription(json) {
  if (json === null || typeof json !== "object") return { refused: "a subscription is an object" };
  const { endpoint, keys } = json;
  if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT_LENGTH) return { refused: "the endpoint is missing or too long" };
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return { refused: "the endpoint is not a URL" };
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return { refused: "the endpoint is not a plain https URL" };
  if (!isPushHost(url.hostname)) return { refused: "the endpoint is not a known push service" };
  const p256dh = exactBytes(keys?.p256dh, 65);
  if (p256dh === null || p256dh[0] !== 0x04) return { refused: "keys.p256dh is not a P-256 public key" };
  const auth = exactBytes(keys?.auth, 16);
  if (auth === null) return { refused: "keys.auth is not 16 bytes" };
  const wakeKey = exactBytes(json.wakeKey, WAKE_KEY_LENGTH);
  if (wakeKey === null) return { refused: "the device has no ML-KEM-768 wake key to seal notices to" };
  return { endpoint: url.href, p256dh, auth, wakeKey };
}
