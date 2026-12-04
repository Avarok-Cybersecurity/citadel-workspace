/**
 * Web Push as the multipath crate's `NotifyPath` (citadel-multipath `path.rs`): the SERVER's way to
 * reach a device whose page is closed. `notify(target, notice)` resolves to "Accepted" or
 * "TargetGone" (the subscription is dead for good; the caller unregisters it) and throws a
 * `NotifyError` for anything worth retrying.
 *
 * A deployment without a VAPID key uses `NO_NOTIFY`, which says so on every call: never a silent
 * success, never a default key.
 */
import { encrypt } from "./ece.mjs";
import { vapidAuthorization, vapidPublicKey } from "./vapid.mjs";

export class NotifyError extends Error {
  /** `down`: nothing can be sent (no notify path at all), as `LinkError::is_down`. `retryAfterMs`: what the push service asked for, or null. */
  constructor(message, { down, retryAfterMs }) {
    super(message);
    this.name = "NotifyError";
    this.down = down;
    this.retryAfterMs = retryAfterMs;
  }
}

/** The crate's `NoNotify`: a node with no notification subsystem. */
export const NO_NOTIFY = Object.freeze({
  available: false,
  async notify() {
    throw new NotifyError("this server has no push key configured", { down: true, retryAfterMs: null });
  },
});

/** Statuses after which the subscription will never work again (RFC 8030 §7.3, and every push service's practice). */
const GONE = new Set([404, 410]);

function retryAfterMs(response, nowMs) {
  const value = response.headers.get("retry-after");
  if (value === null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs);
}

export class WebPushNotify {
  /**
   * `jwk`: the VAPID key (vapid.mjs). `subject`: the operator contact. `ttlSeconds`: how long a
   * push service may hold an undelivered push. `io`: `{ subtle, fetch, nowMs, randomBytes(n) }`.
   */
  constructor({ jwk, subject, ttlSeconds, io }) {
    this.available = true;
    /** What a browser subscribes with (`applicationServerKey`). */
    this.publicKey = vapidPublicKey(jwk);
    this.jwk = jwk;
    this.subject = subject;
    this.ttlSeconds = ttlSeconds;
    this.io = io;
  }

  /** `target`: `{ endpoint, p256dh, auth, topic }`. `notice`: the sealed notice's bytes. */
  async notify(target, notice) {
    const { subtle, nowMs, randomBytes } = this.io;
    const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const publicKey = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
    const body = await encrypt({
      subtle, plaintext: notice, uaPublic: target.p256dh, authSecret: target.auth,
      serverKeys: { privateKey: pair.privateKey, publicKey }, salt: randomBytes(16),
    });
    const authorization = await vapidAuthorization({
      subtle, jwk: this.jwk, endpoint: target.endpoint, subject: this.subject, nowSeconds: Math.floor(nowMs() / 1000),
    });
    let response;
    try {
      response = await this.io.fetch(target.endpoint, {
        method: "POST",
        headers: {
          authorization,
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
          ttl: String(this.ttlSeconds),
          urgency: "high",
          // One topic per device: the push service replaces an undelivered push with the newer one.
          topic: target.topic,
        },
        body,
      });
    } catch (e) {
      throw new NotifyError(`the push service could not be reached: ${e?.message ?? e}`, { down: false, retryAfterMs: null });
    }
    if (response.status >= 200 && response.status < 300) return "Accepted";
    if (GONE.has(response.status)) return "TargetGone";
    throw new NotifyError(`the push service answered ${response.status}`, { down: false, retryAfterMs: retryAfterMs(response, nowMs()) });
  }
}
