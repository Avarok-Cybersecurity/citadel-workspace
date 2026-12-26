/**
 * The activity a volunteer's row shows, from its session's tunnel notifications: who it helps
 * now, how much it forwarded, and the last twenty starts and stops, newest first.
 */
import { describe, expect, it } from 'vitest';
import type { VolunteerTunnelEvent } from 'citadel-internal-service-wasm-client';
import { NO_ACTIVITY, RECENT_LIMIT, tunnelEventOf, withEvent, type VolunteerActivity } from '../tunnels';

const started = (a: bigint, b: bigint): VolunteerTunnelEvent => ({ started: { between: [a, b] as [bigint, bigint] } });
const stopped = (a: bigint, b: bigint, bytes: bigint): VolunteerTunnelEvent => ({ stopped: { between: [a, b] as [bigint, bigint], reason: 'idle' as const, bytes, seconds: 3 } });

describe('what a volunteer is doing', () => {
  it('counts a pair once whichever way round it is named, until it stops', () => {
    let now: VolunteerActivity = withEvent(NO_ACTIVITY, started(3n, 5n), 1);
    now = withEvent(now, started(7n, 9n), 2);
    expect(now.helping.size).toBe(2);
    now = withEvent(now, stopped(5n, 3n, 1_500n), 3);
    expect([...now.helping]).toEqual(['7:9']);
    expect(now.forwardedBytes).toBe(1_500n);
    expect(now.recent.map((e) => e.at)).toEqual([3, 2, 1]);
    expect(now.recent[0].stopped).toEqual({ reason: 'idle', bytes: 1_500n });
  });

  it('keeps only the last twenty entries', () => {
    let now: VolunteerActivity = NO_ACTIVITY;
    for (let i: number = 0; i < RECENT_LIMIT + 5; i++) now = withEvent(now, started(1n, BigInt(i + 2)), i);
    expect(now.recent).toHaveLength(RECENT_LIMIT);
    expect(now.recent[0].at).toBe(RECENT_LIMIT + 4);
  });

  it("reads only this session's notification, bare or under Response", () => {
    const body: Record<string, unknown> = { cid: 42n, request_id: null, event: started(3n, 5n) };
    expect(tunnelEventOf({ VolunteerTunnelNotification: body }, 42n)).toEqual(started(3n, 5n));
    expect(tunnelEventOf({ Response: { VolunteerTunnelNotification: body } }, 42n)).toEqual(started(3n, 5n));
    expect(tunnelEventOf({ VolunteerTunnelNotification: body }, 43n), 'another session').toBeNull();
    expect(tunnelEventOf({ PeerPathChangedNotification: body }, 42n)).toBeNull();
  });
});
