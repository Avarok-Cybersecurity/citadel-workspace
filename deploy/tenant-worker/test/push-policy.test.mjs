/**
 * The notifier's decisions (control/push/notifier-policy.mjs), as pure functions: coalescing, the
 * retry schedule with its jitter bounds, the end of retries at expiry, and the rate limit.
 */
import { describe, expect, it } from "vitest";
import { acked, afterSend, deposited, pushPolicy, sendableAt } from "../control/push/notifier-policy.mjs";

const policy = pushPolicy({ retrySeconds: [30, 120, 3600], minIntervalSeconds: 10, jitter: 0.1 });
const T = 1_000_000;
const DAY = 86_400_000;

describe("the notifier policy", () => {
  it("schedules a first deposit now, and coalesces later ones into it", () => {
    const first = deposited(null, { upTo: 3n, expiresMs: T + DAY, nowMs: T });
    expect(first).toEqual({ up_to: 3n, expires_ms: T + DAY, attempt: 0, due_ms: T });
    const sent = { ...first, attempt: 1, due_ms: T + 30_000 };
    expect(deposited(sent, { upTo: 9n, expiresMs: T + 2 * DAY, nowMs: T + 5 })).toEqual({ ...sent, up_to: 9n, expires_ms: T + 2 * DAY });
    expect(deposited(sent, { upTo: 1n, expiresMs: T, nowMs: T + 5 }).up_to).toBe(3n);
  });

  it("retries on the schedule, the last delay repeating, within the jitter", () => {
    let row = deposited(null, { upTo: 1n, expiresMs: T + 10 * DAY, nowMs: T });
    const delays = [];
    for (const r of [0, 0.999, 0.5, 0.5]) {
      const next = afterSend(policy, row, "Accepted", { nowMs: T, random: () => r });
      delays.push(next.due_ms - T);
      row = next;
    }
    expect(delays[0]).toBe(27_000);
    expect(delays[1]).toBeGreaterThan(131_000);
    expect(delays[1]).toBeLessThanOrEqual(132_000);
    expect(delays.slice(2)).toEqual([3_600_000, 3_600_000]);
  });

  it("waits at least as long as the push service asked", () => {
    const row = deposited(null, { upTo: 1n, expiresMs: T + DAY, nowMs: T });
    expect(afterSend(policy, row, { failed: { retryAfterMs: 90_000 } }, { nowMs: T, random: () => 0.5 }).due_ms).toBe(T + 90_000);
  });

  it("stops when the target is gone or the next notice would come after expiry", () => {
    const row = deposited(null, { upTo: 1n, expiresMs: T + 1000, nowMs: T });
    expect(afterSend(policy, row, "TargetGone", { nowMs: T, random: () => 0.5 })).toBeNull();
    expect(afterSend(policy, row, "Accepted", { nowMs: T, random: () => 0.5 })).toBeNull();
  });

  it("ends a notice on an ack that covers it, not on one short of it", () => {
    const row = deposited(null, { upTo: 5n, expiresMs: T + DAY, nowMs: T });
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
    for (const bad of [{ retrySeconds: [] }, { retrySeconds: [0] }, { retrySeconds: [1.5] }, { jitter: 1 }, { jitter: -0.1 }, { minIntervalSeconds: -1 }]) {
      expect(() => pushPolicy({ retrySeconds: [30], minIntervalSeconds: 10, jitter: 0.1, ...bad }), JSON.stringify(bad)).toThrow(/push/);
    }
  });
});
