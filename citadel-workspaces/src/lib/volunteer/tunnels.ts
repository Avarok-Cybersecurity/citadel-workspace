/**
 * What this volunteer is doing, from the agent's VolunteerTunnelNotification (CID-routed, so only
 * this window's session's arrive): the pairs it helps now, how much it forwarded this run, and the
 * last twenty starts and stops. Kept in memory for the agent run the window sees; pure.
 */
import type { VolunteerStopReason, VolunteerTunnelEvent } from 'citadel-internal-service-wasm-client';

export const RECENT_LIMIT: number = 20;

export interface RecentEntry {
  at: number;
  between: readonly [bigint, bigint];
  /** Null for a start. */
  stopped: { reason: VolunteerStopReason; bytes: bigint } | null;
}

export interface VolunteerActivity {
  /** The pairs helped now, each as `${low}:${high}`. */
  helping: ReadonlySet<string>;
  forwardedBytes: bigint;
  /** Newest first. */
  recent: readonly RecentEntry[];
}

export const NO_ACTIVITY: VolunteerActivity = { helping: new Set<string>(), forwardedBytes: 0n, recent: [] };

function pairKey([a, b]: readonly [bigint, bigint]): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** The pairs helped now, each low then high, in a stable order. */
export function helpingPairs(activity: VolunteerActivity): Array<readonly [bigint, bigint]> {
  return [...activity.helping].sort().map((key: string): readonly [bigint, bigint] => {
    const [a, b] = key.split(':');
    return [BigInt(a), BigInt(b)];
  });
}

/** `activity` after `event`, told at `at` (ms). */
export function withEvent(activity: VolunteerActivity, event: VolunteerTunnelEvent, at: number): VolunteerActivity {
  const helping: Set<string> = new Set(activity.helping);
  let entry: RecentEntry;
  let forwardedBytes: bigint = activity.forwardedBytes;
  if ('started' in event) {
    helping.add(pairKey(event.started.between));
    entry = { at, between: event.started.between, stopped: null };
  } else {
    const { between, reason, bytes } = event.stopped;
    helping.delete(pairKey(between));
    forwardedBytes += bytes;
    entry = { at, between, stopped: { reason, bytes } };
  }
  return { helping, forwardedBytes, recent: [entry, ...activity.recent].slice(0, RECENT_LIMIT) };
}

/** The event a wire message carries for session `cid`; null for anything else. */
export function tunnelEventOf(message: Record<string, unknown>, cid: bigint): VolunteerTunnelEvent | null {
  const outer: Record<string, unknown> = (message.Response as Record<string, unknown> | undefined) ?? message;
  const body: unknown = outer.VolunteerTunnelNotification;
  if (typeof body !== 'object' || body === null) return null;
  const n: { cid?: unknown; event?: unknown } = body as { cid?: unknown; event?: unknown };
  if (n.cid !== cid || typeof n.event !== 'object' || n.event === null) return null;
  return n.event as VolunteerTunnelEvent;
}
