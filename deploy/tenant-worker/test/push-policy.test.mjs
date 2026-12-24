/**
 * The notifier's decisions (control/push/notifier-policy.mjs), as pure functions: coalescing,
 * no reminders, the backoff for an unavailable push service with its jitter bounds, its end at
 * expiry, and the rate limit.
 */
import { describe, expect, it } from "vitest";
import { acked, afterSend, deposited, pushPolicy, sendableAt } from "../control/push/notifier-policy.mjs";

const policy = pushPolicy({ backoffSeconds: [30, 120, 3600], minIntervalSeconds: 10, jitter: 0.1 });
const T = 1_000_000;
const DAY = 86_400_000;
/** Stand-ins for the kernel's signed catch-ups, one per cursor: the policy only keeps the right one. */
const signed = (upTo) => Uint8Array.from([2, 1, 3, Number(upTo)]);

describe("the notifier policy", () => {
  it("schedules a first deposit now, and coalesces later ones into it", () => {
    const first = deposited(null, { upTo: 3n, notice: signed(3n), expiresMs: T + DAY, nowMs: T });
    expect(first).toEqual({ up_to: 3n, expires_ms: T + DAY, attempt: 0, due_ms: T, notice: signed(3n) });
    const sent = { ...first, attempt: 1, due_ms: T + 30_000 };
    expect(deposited(sent, { upTo: 9n, notice: signed(9n), expiresMs: T + 2 * DAY, nowMs: T + 5 })).toEqual({ ...sent, up_to: 9n, expires_ms: T + 2 * DAY, notice: signed(9n) });
    const lower = deposited(sent, { upTo: 1n, notice: signed(1n), expiresMs: T, nowMs: T + 5 });
    expect([lower.up_to, lower.notice]).toEqual([3n, signed(3n)]);
  });

  // Control: let `deposited` take a deposit with no notice -> a row with nothing signed to send,
  // which is the unsigned path the catch-up replaced.
  it("refuses a deposit that carries no signed catch-up", () => {
    expect(() => deposited(null, { upTo: 3n, expiresMs: T + DAY, nowMs: T })).toThrow(/signed catch-up/);
    expect(() => deposited(null, { upTo: 3n, notice: new Uint8Array(0), expiresMs: T + DAY, nowMs: T })).toThrow(/signed catch-up/);
  });

  it("never sends an accepted notice again: no reminders", () => {
    const row = deposited(null, { upTo: 3n, notice: signed(3n), expiresMs: T + DAY, nowMs: T });
    expect(afterSend(policy, row, 3n, "Accepted", { nowMs: T, random: () => 0.5 })).toBeNull();
  });

  it("leaves a notice due now when a new message raised the cursor during the send", () => {
    const raised = { ...deposited(null, { upTo: 3n, notice: signed(3n), expiresMs: T + DAY, nowMs: T }), up_to: 4n, attempt: 2 };
    expect(afterSend(policy, raised, 3n, "Accepted", { nowMs: T + 5, random: () => 0.5 })).toEqual({ ...raised, attempt: 0, due_ms: T + 5 });
  });

  it("backs off while the push service is unavailable, the last delay repeating, within the jitter", () => {
    let row = deposited(null, { upTo: 1n, notice: signed(1n), expiresMs: T + 10 * DAY, nowMs: T });
    const delays = [];
    for (const r of [0, 0.999, 0.5, 0.5]) {
      const next = afterSend(policy, row, 1n, { unavailable: { retryAfterMs: null } }, { nowMs: T, random: () => r });
      delays.push(next.due_ms - T);
      row = next;
    }
    expect(delays[0]).toBe(27_000);
    expect(delays[1]).toBeGreaterThan(131_000);
    expect(delays[1]).toBeLessThanOrEqual(132_000);
    expect(delays.slice(2)).toEqual([3_600_000, 3_600_000]);
  });

  it("waits at least as long as the push service asked", () => {
    const row = deposited(null, { upTo: 1n, notice: signed(1n), expiresMs: T + DAY, nowMs: T });
    expect(afterSend(policy, row, 1n, { unavailable: { retryAfterMs: 90_000 } }, { nowMs: T, random: () => 0.5 }).due_ms).toBe(T + 90_000);
  });

  it("stops when the target is gone, the push was refused, the row ended, or the next try is past expiry", () => {
    const row = deposited(null, { upTo: 1n, notice: signed(1n), expiresMs: T + 1000, nowMs: T });
    const at = { nowMs: T, random: () => 0.5 };
    expect(afterSend(policy, row, 1n, "TargetGone", at)).toBeNull();
    expect(afterSend(policy, row, 1n, { refused: "400" }, at)).toBeNull();
    expect(afterSend(policy, null, 1n, { unavailable: { retryAfterMs: null } }, at)).toBeNull();
    expect(afterSend(policy, row, 1n, { unavailable: { retryAfterMs: null } }, at)).toBeNull();
    expect(() => afterSend(policy, row, 1n, "Maybe", at)).toThrow(/no such push outcome/);
  });

  it("ends a notice on an ack that covers it, not on one short of it", () => {
    const row = deposited(null, { upTo: 5n, notice: signed(5n), expiresMs: T + DAY, nowMs: T });
    expect(acked(row, 5n)).toBeNull();
    expect(acked(row, 4n)).toBe(row);
    expect(acked(null, 9n)).toBeNull();
  });

  it("rate-limits by the last push to the device", () => {
    expect(sendableAt(policy, null, T)).toBe(T);
    expect(sendableAt(policy, T - 3_000, T)).toBe(T + 7_000);
    expect(sendableAt(policy, T - 60_000, T)).toBe(T);
  });

  it("refuses a schedule or jitter with no sense, rather than defaulting", () => {
    for (const bad of [{ backoffSeconds: [] }, { backoffSeconds: [0] }, { backoffSeconds: [1.5] }, { jitter: 1 }, { jitter: -0.1 }, { minIntervalSeconds: -1 }]) {
      expect(() => pushPolicy({ backoffSeconds: [30], minIntervalSeconds: 10, jitter: 0.1, ...bad }), JSON.stringify(bad)).toThrow(/push/);
    }
  });
});
