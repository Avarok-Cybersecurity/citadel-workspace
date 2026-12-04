/**
 * The notifier loop's decisions (MultipathMessenger part 3.4), as pure functions of a device's
 * pending row and the clock. No storage, no network: tenant-push.mjs does those.
 *
 * A pending row is `{ up_to: bigint, expires_ms, attempt, due_ms }`: the newest mailbox cursor the
 * device must fetch up to, when the last item it covers expires, how many notices were sent for
 * it, and when the next is due.
 */

/**
 * The policy from configuration (control/http.mjs `pushConfig`): `retrySeconds`, the delays after
 * each send (the last repeats); `minIntervalSeconds`, the least time between two pushes to one
 * device; `jitter`, the fraction each delay may vary by.
 */
export function pushPolicy({ retrySeconds, minIntervalSeconds, jitter }) {
  if (!Array.isArray(retrySeconds) || retrySeconds.length === 0 || !retrySeconds.every((s) => Number.isInteger(s) && s > 0)) {
    throw new Error("the push retry schedule is one or more positive whole seconds");
  }
  if (!Number.isInteger(minIntervalSeconds) || minIntervalSeconds < 0) throw new Error("the push minimum interval is whole seconds");
  if (typeof jitter !== "number" || !(jitter >= 0 && jitter < 1)) throw new Error("the push jitter is a fraction from 0 to under 1");
  return Object.freeze({ retryMs: retrySeconds.map((s) => s * 1000), minIntervalMs: minIntervalSeconds * 1000, jitter });
}

/**
 * A deposit for the device. A device with nothing pending gets a notice due now; one already
 * pending only has its cursor and expiry raised (coalescing: one push per burst, not per item).
 */
export function deposited(pending, { upTo, expiresMs, nowMs }) {
  if (typeof upTo !== "bigint") throw new Error("a mailbox cursor is a bigint");
  if (pending === null) return { up_to: upTo, expires_ms: expiresMs, attempt: 0, due_ms: nowMs };
  return { ...pending, up_to: upTo > pending.up_to ? upTo : pending.up_to, expires_ms: Math.max(pending.expires_ms, expiresMs) };
}

/** The device acked its mailbox `upTo`: the pending notice is done if that covers it. */
export const acked = (pending, upTo) => (pending !== null && pending.up_to <= upTo ? null : pending);

/**
 * When a due notice may actually be sent: now, or once `minIntervalMs` has passed since the last
 * push to this device (`lastSentMs`, null for never).
 */
export function sendableAt(policy, lastSentMs, nowMs) {
  return lastSentMs === null ? nowMs : Math.max(nowMs, lastSentMs + policy.minIntervalMs);
}

/**
 * The row after a send. `outcome`: "Accepted", "TargetGone" or `{ failed: { retryAfterMs } }`.
 * `random()` is in [0, 1). Null: nothing more is pending (the target is gone, or the next notice
 * would come after everything it covers has expired).
 */
export function afterSend(policy, pending, outcome, { nowMs, random }) {
  if (outcome === "TargetGone") return null;
  const base = policy.retryMs[Math.min(pending.attempt, policy.retryMs.length - 1)];
  const delay = Math.round(base * (1 + policy.jitter * (2 * random() - 1)));
  const asked = outcome === "Accepted" ? 0 : (outcome.failed.retryAfterMs ?? 0);
  const due = nowMs + Math.max(delay, asked);
  if (due > pending.expires_ms) return null;
  return { ...pending, attempt: pending.attempt + 1, due_ms: due };
}
