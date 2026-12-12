/**
 * The registration service's peer check (ListAllPeers, every 30 s) went on in a window whose
 * account had been moved to another one, and the agent refused it each time (measured on 0.15.21
 * with separate browser profiles). While moved away it asks nothing; brought back, it asks again.
 *
 * Nothing is mocked: the poll runs on vitest's fake clock against a counting fake agent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPeerPoll, type PeerPoll } from '../peer-poll';

const INTERVAL_MS: number = 30_000;
const OWN: bigint = 7n;

describe('the peer poll in a window moved away', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks nothing while away, and again once back', async () => {
    let checks: number = 0;
    let away: boolean = true;
    const poll: PeerPoll = startPeerPoll({
      check: async (): Promise<void> => { checks++; },
      currentCid: async (): Promise<bigint | null> => OWN,
      mayAsk: (cid: bigint): boolean => !(away && cid === OWN),
      activeSessions: async () => ({ ok: true, sessions: [], signedOut: [] }),
      onSessionGone: (): void => undefined,
      onError: (): void => undefined,
    }, INTERVAL_MS);
    await poll.runNow();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(checks).toBe(0);

    away = false;
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(checks).toBe(1);
    poll.stop();
  });
});
