/**
 * Web Push as the multipath crate's `NotifyPath` (citadel-multipath `path.rs`): the SERVER's way to
 * reach a device whose page is closed. `notify(target, notice)` resolves to "Accepted" or
 * "TargetGone" (the subscription is dead for good; the caller unregisters it) and throws a
 * `NotifyError` otherwise: `unavailable` when the push service is down for now (a 5xx, a 429, or
 * no answer: worth sending again after a backoff), not when it refused this push for good.
 *
 * A deployment without a VAPID key uses `NO_NOTIFY`, which says so on every call: never a silent
 * success, never a default key.
 */
import { encrypt } from "./ece.mjs";
import { vapidAuthorization, vapidPublicKey } from "./vapid.mjs";

export class NotifyError extends Error {
  /**
   * `down`: nothing can be sent (no notify path at all), as `LinkError::is_down`. `unavailable`:
   * the push service could not take it for now. `retryAfterMs`: what the push service asked for,
   * or null.
   */
  constructor(message, { down, unavailable, retryAfterMs }) {
    super(message);
    this.name = "NotifyError";
    this.down = down;
    this.unavailable = unavailable;
    this.retryAfterMs = retryAfterMs;
  }
}

/** The crate's `NoNotify`: a node with no notification subsystem. */
export const NO_NOTIFY = Object.freeze({
  available: false,
  async notify() {
    throw new NotifyError("this server has no push key configured", { down: true, unavailable: false, retryAfterMs: null });
  },
});

/** Statuses after which the subscription will never work again (RFC 8030 §7.3, and every push service's practice). */
const GONE = new Set([404, 410]);
/** The push service is down or busy for now: a 5xx, or 429 Too Many Requests. */
const unavailableStatus = (status) => status >= 500 || status === 429;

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

  /**
   * `target`: `{ endpoint, p256dh, auth }`. `notice`: the sealed notice's bytes. `urgency`: RFC 8030
   * §5.3's "normal" or "high". `topic`: the push service replaces an undelivered push of the same
   * topic with this one, or null for a push nothing replaces.
   */
  async notify(target, notice, { urgency, topic }) {
    if (urgency !== "normal" && urgency !== "high") throw new Error(`a push's urgency is "normal" or "high", not ${String(urgency)}`);
    if (topic !== null && typeof topic !== "string") throw new Error("a push's topic is a string or null");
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
          urgency,
          ...(topic === null ? {} : { topic }),
        },
        body,
      });
    } catch (e) {
      throw new NotifyError(`the push service could not be reached: ${e?.message ?? e}`, { down: false, unavailable: true, retryAfterMs: null });
    }
    if (response.status >= 200 && response.status < 300) return "Accepted";
    if (GONE.has(response.status)) return "TargetGone";
    throw new NotifyError(`the push service answered ${response.status}`, {
      down: false, unavailable: unavailableStatus(response.status), retryAfterMs: retryAfterMs(response, nowMs()),
    });
  }
}
