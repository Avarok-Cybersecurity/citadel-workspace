/**
 * The only tab open connects at once. It waited 2.5 s for another tab to speak, on every launch and
 * reload, with nobody there to answer (live audit D23). With another tab open, or where the browser
 * cannot say, the wait stands: a tab that led too early would open a second socket.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { startLeaderElection, stopLeaderElection, type LeaderElectionState } from '../channel-leader-election';
import { instanceManager } from '../instance-manager';
import { claimInTurn, isOnlyTab } from '../tab-locks';

/** The browser's lock table, shared by the "tabs" of one test. jsdom has none. */
function browserLocks(): LockManager {
  const held: LockInfo[] = [];
  return {
    request: async (name: string, options: LockOptions, run: (lock: Lock) => Promise<unknown>): Promise<unknown> => {
      held.push({ name, mode: options.mode });
      return run({ name, mode: options.mode ?? 'exclusive' });
    },
    query: async (): Promise<LockManagerSnapshot> => ({ held: [...held], pending: [] }),
  } as unknown as LockManager;
}

let state: LeaderElectionState;
beforeEach(() => {
  vi.useFakeTimers();
  instanceManager.setLeader(false, '');
  state = { lastLeaderHeartbeat: 0, leaderCheckInterval: null, heartbeatInterval: null, initTime: 0, challenge: null, send: vi.fn() };
});
afterEach(() => { stopLeaderElection(state); instanceManager.setLeader(false, ''); vi.useRealTimers(); });

describe('isOnlyTab', () => {
  it('says yes to a lone tab, and no to the second', async () => {
    const locks: LockManager = browserLocks();
    expect(await isOnlyTab(locks)).toBe(true);
    expect(await isOnlyTab(locks)).toBe(false);
  });

  it('says no to both of two tabs opening together', async () => {
    const locks: LockManager = browserLocks();
    expect(await Promise.all([isOnlyTab(locks), isOnlyTab(locks)])).toEqual([false, false]);
  });

  it('says no where the browser has no locks, or refuses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await isOnlyTab(undefined)).toBe(false);
    expect(await isOnlyTab({ request: async () => { throw new Error('denied'); } } as unknown as LockManager)).toBe(false);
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
    const claim: Mock = vi.fn(() => { throw new Error('the claim failed'); });
    await expect(claimInTurn(browserLocks(), claim)).rejects.toThrow('the claim failed');
    expect(claim).toHaveBeenCalledTimes(1);
  });
});

describe('the election', () => {
  it('leads at once in the only tab', async () => {
    startLeaderElection(state, Promise.resolve(true));
    await vi.advanceTimersByTimeAsync(0);
    expect(instanceManager.isLeader).toBe(true);
  });

  it('waits its full time when another tab may be there', async () => {
    startLeaderElection(state, Promise.resolve(false));
    await vi.advanceTimersByTimeAsync(2_400);
    expect(instanceManager.isLeader).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(instanceManager.isLeader).toBe(true);
  });

  it('does not lead over a leader heard while it was asking', async () => {
    startLeaderElection(state, Promise.resolve(true));
    state.lastLeaderHeartbeat = Date.now();
    await vi.advanceTimersByTimeAsync(0);
    expect(instanceManager.isLeader).toBe(false);
  });

  it('does not lead once stopped', async () => {
    startLeaderElection(state, Promise.resolve(true));
    stopLeaderElection(state);
    await vi.advanceTimersByTimeAsync(0);
    expect(instanceManager.isLeader).toBe(false);
  });
});
