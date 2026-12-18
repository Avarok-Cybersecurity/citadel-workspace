/**
 * While an update this page started restarts the agent, the leader retries every RESTART_RETRY_MS
 * instead of on a backoff grown to 30 s, so it is back within about that of the new agent
 * answering. Once the restart has ended, the backoff paces it again.
 *
 * The real LeaderReconnect and ReconnectBackoff; `reopen` asks the backoff as
 * createWebSocketAsLeader does, so an attempt the window would refuse shows as refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSignal } from '@/lib/__tests__/fake-signals';

// leader-reconnect reaches instanceChannel for its page wiring (BroadcastChannel, absent in jsdom);
// `report` is injected here, so it is never called.
vi.mock('../../multi-instance', () => ({ instanceChannel: { send: vi.fn() } }));

const { LeaderReconnect, RESTART_RETRY_MS } = await import('../leader-reconnect');
const { ReconnectBackoff, AGENT_RECONNECT_BACKOFF, systemClock } = await import('../reconnect-backoff');

interface Rig { admitted: number; connectedAt: number | null; agentBack: boolean; restarting: boolean }

/** A leader whose backoff has grown (five failures: a 16 s window), now losing its socket. */
function leaderDuringAnUpdate(restarting: boolean): Rig {
  const backoff: InstanceType<typeof ReconnectBackoff> = new ReconnectBackoff(AGENT_RECONNECT_BACKOFF, systemClock);
  for (let i: number = 0; i < 5; i += 1) backoff.attemptFailed();
  const rig: Rig = { admitted: 0, connectedAt: null, agentBack: false, restarting };
  const reconnect: InstanceType<typeof LeaderReconnect> = new LeaderReconnect({
    backoff,
    wanted: (): boolean => rig.connectedAt === null,
    reopen: async (): Promise<void> => {
      backoff.admitAttempt();
      rig.admitted += 1;
      if (rig.agentBack) { rig.connectedAt = Date.now(); reconnect.connected(); return; }
      backoff.attemptFailed();
      throw new Error('the agent did not answer');
    },
    report: (): void => undefined,
    network: new FakeSignal(true),
    restarting: (): boolean => rig.restarting,
  });
  reconnect.lost();
  return rig;
}

describe('the leader reconnect while an update restarts the agent', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('tries every couple of seconds, each attempt admitted, not refused by the grown window', async () => {
    const rig: Rig = leaderDuringAnUpdate(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(RESTART_RETRY_MS).toBeLessThanOrEqual(2_000);
    expect(rig.admitted).toBeGreaterThanOrEqual(Math.floor(10_000 / 2_000));
  });

  it('is back within about two seconds of the new agent answering', async () => {
    const rig: Rig = leaderDuringAnUpdate(true);
    await vi.advanceTimersByTimeAsync(37_300);
    rig.agentBack = true;
    const answeredAt: number = Date.now();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(rig.connectedAt).not.toBeNull();
    expect((rig.connectedAt ?? Infinity) - answeredAt).toBeLessThanOrEqual(2_000);
  });

  it('without a restart, the backoff paces it as before (nothing in the first 2 s)', async () => {
    const rig: Rig = leaderDuringAnUpdate(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(rig.admitted).toBe(0);
  });

  it('goes back to the backoff once the restart has ended', async () => {
    const rig: Rig = leaderDuringAnUpdate(true);
    await vi.advanceTimersByTimeAsync(6_000);
    rig.restarting = false;
    // Let the timer armed while restarting fire, then count over a window the restart pace would fill.
    await vi.advanceTimersByTimeAsync(RESTART_RETRY_MS);
    const before: number = rig.admitted;
    await vi.advanceTimersByTimeAsync(12_000);
    expect(rig.admitted - before).toBeLessThan(Math.floor(12_000 / RESTART_RETRY_MS));
  });
});
