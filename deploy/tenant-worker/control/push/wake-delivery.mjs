/**
 * Wake notices (kernel `wake_notices`): the kernel decided, counted and signed one notice per
 * device (notice v2); this delivers each to its device through Web Push, sealed to the device's
 * wake key as bytes (wake-seal.mjs `wakeBinary`).
 *
 * - Urgency follows the kind: a Basic notice is "normal", a Persistent one or a Call "high".
 * - No topic: a wake notice neither replaces nor is replaced by another push, a mailbox's included.
 * - The per-device minimum interval holds (notifier-policy.mjs `sendableAt`): a device pushed to
 *   moments ago is skipped, not queued, since the notice expires and the sender is told it went.
 * - A push service that says the subscription is gone unregisters the device, as for the mailbox.
 */
import { MAX_PLAINTEXT_BYTES } from "./ece.mjs";
import { sendableAt } from "./notifier-policy.mjs";

/** Each kind's RFC 8030 urgency. */
export const WAKE_URGENCY = Object.freeze({ Basic: "normal", Persistent: "high", Call: "high" });

/**
 * Delivers `notices` (`[{ deviceId, notice: Uint8Array }]`) to `userId`'s devices through `push`
 * (a TenantPush). Resolves to how many went, and why the rest did not.
 */
export async function deliverWakeNotices(push, { userId, kind, notices, nowMs }) {
  const urgency = WAKE_URGENCY[kind];
  if (urgency === undefined) throw new Error(`a wake notice's kind is Basic, Persistent or Call, not ${String(kind)}`);
  const outcome = { sent: 0, noTarget: 0, tooSoon: 0, gone: 0, failed: 0 };
  for (const { deviceId, notice } of notices) {
    const target = push.target(userId, deviceId);
    if (target === null) {
      outcome.noTarget += 1;
      continue;
    }
    if (sendableAt(push.policy, target.last_sent_ms, nowMs) > nowMs) {
      outcome.tooSoon += 1;
      continue;
    }
    const payload = await push.seal.wakeBinary(target.wake_key, notice);
    if (payload.length > MAX_PLAINTEXT_BYTES) {
      throw new Error(`a sealed wake notice is ${payload.length} bytes; one push carries at most ${MAX_PLAINTEXT_BYTES}`);
    }
    push.sentTo(userId, deviceId, nowMs);
    try {
      if ((await push.notify.notify(target, payload, { urgency, topic: null })) === "TargetGone") {
        push.unregister(userId, deviceId);
        outcome.gone += 1;
      } else {
        outcome.sent += 1;
      }
    } catch (e) {
      console.warn(`[tenant] wake notice push failed: ${e?.message ?? e}`);
      outcome.failed += 1;
    }
  }
  return outcome;
}
