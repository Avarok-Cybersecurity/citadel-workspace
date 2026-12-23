/**
 * The notifier loop's decisions (MultipathMessenger part 3.4), as pure functions of a device's
 * pending row and the clock. No storage, no network: tenant-push.mjs does those.
 *
 * A pending row is `{ up_to: bigint, expires_ms, attempt, due_ms, notice }`: the newest mailbox
 * cursor the device must fetch up to, when the last item it covers expires, how many notices were
 * sent for it, when the next is due, and the signed catch-up for that cursor (bytes).
 */

/**
 * The policy from configuration (control/push/config.mjs `pushConfig`): `backoffSeconds`, the
 * delays before re-sending a push the push service could not take for now (the last repeats);
 * `minIntervalSeconds`, the least time between two pushes to one device; `jitter`, the fraction
 * each delay may vary by.
 *
 * There is no reminder schedule. A device is told once per batch of unread messages; it is told
 * again only when a new message arrives. The backoff is for delivery failures alone.
 */
export function pushPolicy({ backoffSeconds, minIntervalSeconds, jitter }) {
  if (!Array.isArray(backoffSeconds) || backoffSeconds.length === 0 || !backoffSeconds.every((s) => Number.isInteger(s) && s > 0)) {
    throw new Error("the push backoff is one or more positive whole seconds");
  }
  if (!Number.isInteger(minIntervalSeconds) || minIntervalSeconds < 0) throw new Error("the push minimum interval is whole seconds");
  if (typeof jitter !== "number" || !(jitter >= 0 && jitter < 1)) throw new Error("the push jitter is a fraction from 0 to under 1");
  return Object.freeze({ backoffMs: backoffSeconds.map((s) => s * 1000), minIntervalMs: minIntervalSeconds * 1000, jitter });
}

/**
 * A deposit for the device, with `notice`, its signed catch-up. A device with nothing pending gets a
 * notice due now; one already pending (not yet sent, or waiting out a backoff) only has its cursor,
 * its notice and its expiry raised: coalescing, one push per burst, not per item. The notice
 * always matches the cursor: a higher cursor brings its own.
 */
export function deposited(pending, { upTo, expiresMs, notice, nowMs }) {
  if (typeof upTo !== "bigint") throw new Error("a mailbox cursor is a bigint");
  if (!ArrayBuffer.isView(notice) || notice.byteLength === 0) throw new Error("a deposit carries its signed catch-up");
  const signed = new Uint8Array(notice.buffer, notice.byteOffset, notice.byteLength).slice();
  if (pending === null) return { up_to: upTo, expires_ms: expiresMs, attempt: 0, due_ms: nowMs, notice: signed };
  const raised = upTo > pending.up_to;
  return {
    ...pending,
    up_to: raised ? upTo : pending.up_to,
    notice: raised ? signed : pending.notice,
    expires_ms: Math.max(pending.expires_ms, expiresMs),
  };
}

/** The device acked its mailbox `upTo`: a notice not yet sent is done if that covers it. */
export const acked = (pending, upTo) => (pending !== null && pending.up_to <= upTo ? null : pending);

/**
 * When a due notice may actually be sent: now, or once `minIntervalMs` has passed since the last
 * push to this device (`lastSentMs`, null for never).
 */
export function sendableAt(policy, lastSentMs, nowMs) {
  return lastSentMs === null ? nowMs : Math.max(nowMs, lastSentMs + policy.minIntervalMs);
}

/**
 * The row after a send of the notice up to `sentUpTo`. `pending` is the row as it stands after
 * the send (a deposit during it may have raised the cursor). `outcome`: "Accepted", "TargetGone",
 * `{ unavailable: { retryAfterMs } }` (the push service is down for now: a 5xx, a 429, or no
 * answer) or `{ refused }` (it will not take this push: any other answer).
 *
 * Null: nothing more is pending. An accepted push is never sent again; only a cursor raised
 * during the send (a new message) leaves a notice pending, due now (the rate limit spaces it).
 * An unavailable push service gets the backoff, at least as long as it asked, until expiry.
 */
export function afterSend(policy, pending, sentUpTo, outcome, { nowMs, random }) {
  if (pending === null || outcome === "TargetGone" || "refused" in Object(outcome)) return null;
  if (outcome === "Accepted") return pending.up_to > sentUpTo ? { ...pending, attempt: 0, due_ms: nowMs } : null;
  if (!("unavailable" in Object(outcome))) throw new Error(`no such push outcome: ${String(outcome)}`);
  const base = policy.backoffMs[Math.min(pending.attempt, policy.backoffMs.length - 1)];
  const delay = Math.round(base * (1 + policy.jitter * (2 * random() - 1)));
  const due = nowMs + Math.max(delay, outcome.unavailable.retryAfterMs ?? 0);
  if (due > pending.expires_ms) return null;
  return { ...pending, attempt: pending.attempt + 1, due_ms: due };
}
