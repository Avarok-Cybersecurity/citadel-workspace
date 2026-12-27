/**
 * Tabs with no leader to ask claim leadership one at a time (tab-locks.ts). Tabs that opened together ended
 * their wait in the same instant and both led (live audit D23); the real-browser proof is checks-tab-election.mjs.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { startLeaderElection, stopLeaderElection, type LeaderElectionState } from '../channel-leader-election';
import { instanceManager } from '../instance-manager';
import { claimInTurn } from '../tab-locks';

/** A browser whose lock another tab holds until `free()`. jsdom has no locks. */
function heldLock(): { locks: LockManager; free: () => void } {
  let free: () => void = (): void => undefined;
  const freed: Promise<void> = new Promise<void>((done: () => void): void => { free = done; });
  const request = async (_name: string, _options: LockOptions, run: () => Promise<unknown>): Promise<unknown> => { await freed; return run(); };
  return { locks: { request } as unknown as LockManager, free: (): void => free() };
}

let state: LeaderElectionState;
beforeEach(() => {
  vi.useFakeTimers();
  instanceManager.setLeader(false, '');
  state = { lastLeaderHeartbeat: 0, leaderCheckInterval: null, heartbeatInterval: null, initTime: 0, challenge: null, send: vi.fn() };
});
afterEach(() => { stopLeaderElection(state); instanceManager.setLeader(false, ''); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** An election whose first wait is over and whose claim waits for another tab's turn to end. */
async function claimWaiting(): Promise<() => void> {
  const { locks, free } = heldLock();
  vi.stubGlobal('navigator', { locks });
  startLeaderElection(state);
  await vi.advanceTimersByTimeAsync(2_600);
  expect(instanceManager.isLeader).toBe(false);
  return free;
}

describe('a claim waiting for its turn', () => {
  it('is made when the turn comes and nobody leads', async () => {
    (await claimWaiting())();
    await vi.advanceTimersByTimeAsync(0);
    expect(instanceManager.isLeader).toBe(true);
  });

  it('is dropped when a leader was heard meanwhile', async () => {
    const free: () => void = await claimWaiting();
    state.lastLeaderHeartbeat = Date.now();
    free();
    await vi.advanceTimersByTimeAsync(0);
    expect(instanceManager.isLeader).toBe(false);
  });

  it('is dropped when the election was stopped meanwhile', async () => {
    const free: () => void = await claimWaiting();
    stopLeaderElection(state);
    free();
    await vi.advanceTimersByTimeAsync(0);
    expect(instanceManager.isLeader).toBe(false);
    expect(state.send).not.toHaveBeenCalled();
  });
});

describe('claimInTurn', () => {
  it('claims at once where the browser has no locks', () => {
    const claim: Mock = vi.fn();
    void claimInTurn(undefined, claim);
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('claims all the same when no turn comes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const claim: Mock = vi.fn();
    await claimInTurn({ request: async () => { throw new DOMException('timed out', 'TimeoutError'); } } as unknown as LockManager, claim);
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('claims once, and does not hide a claim that failed', async () => {
    const { locks, free } = heldLock();
    free();
    const claim: Mock = vi.fn(() => { throw new Error('the claim failed'); });
    await expect(claimInTurn(locks, claim)).rejects.toThrow('the claim failed');
    expect(claim).toHaveBeenCalledTimes(1);
  });
});
