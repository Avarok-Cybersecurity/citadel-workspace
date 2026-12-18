/**
 * A leader that lost its socket while the device was offline reconnects when the network returns,
 * not when its backoff next happens to fire (up to 30 s later). The backoff stays the fallback
 * for everything no event announces, such as the agent itself restarting.
 *
 * Driven against the real LeaderReconnect and the real ReconnectBackoff, whose window is what
 * refused an early attempt before. The network is a fake signal (fake-signals.ts says why);
 * `reopen` stands for the service's init, and asks the backoff exactly as createWebSocketAsLeader
 * does, so a refused attempt shows here as it would on the page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSignal } from '@/lib/__tests__/fake-signals';

// leader-reconnect reaches instanceChannel for its page wiring (BroadcastChannel, absent in
// jsdom). The class under test takes `report` by injection, so this is never called here.
vi.mock('../../multi-instance', () => ({ instanceChannel: { send: vi.fn() } }));

const { LeaderReconnect } = await import('../leader-reconnect');
const { ReconnectBackoff, AGENT_RECONNECT_BACKOFF, systemClock } = await import('../reconnect-backoff');

interface Rig { attempts: number; admitted: number; network: FakeSignal; reconnect: InstanceType<typeof LeaderReconnect> }

function leaderThatLostItsSocket(): Rig {
  const backoff: InstanceType<typeof ReconnectBackoff> = new ReconnectBackoff(AGENT_RECONNECT_BACKOFF, systemClock);
  for (let i: number = 0; i < 5; i += 1) backoff.attemptFailed();
  const rig: Rig = { attempts: 0, admitted: 0, network: new FakeSignal(false), reconnect: null as never };
  rig.reconnect = new LeaderReconnect({
    backoff,
    wanted: (): boolean => true,
    reopen: async (): Promise<void> => {
      rig.attempts += 1;
      backoff.admitAttempt();
      rig.admitted += 1;
      backoff.attemptFailed();
      throw new Error('the agent did not answer');
    },
    report: (): void => undefined,
    network: rig.network,
    restarting: (): boolean => false,
  });
  rig.reconnect.lost();
  return rig;
}

describe('the leader reconnect, when the network returns', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('attempts at once, and the backoff admits it', async () => {
    const rig: Rig = leaderThatLostItsSocket();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rig.attempts, 'the backoff window (16 s) is still open').toBe(0);
    rig.network.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.attempts).toBe(1);
    expect(rig.admitted, 'not refused as inside the window').toBe(1);
  });

  it('attempts at once when the person asks, whatever the network says', async () => {
    const rig: Rig = leaderThatLostItsSocket();
    await vi.advanceTimersByTimeAsync(1_000);
    await rig.reconnect.now();
    expect(rig.admitted, 'not refused as inside the window').toBe(1);
    await vi.advanceTimersByTimeAsync(AGENT_RECONNECT_BACKOFF.baseDelayMs);
    expect(rig.attempts, 'and goes on by itself from there').toBe(2);
  });

  it('still retries on the backoff when no event comes', async () => {
    const rig: Rig = leaderThatLostItsSocket();
    await vi.advanceTimersByTimeAsync(AGENT_RECONNECT_BACKOFF.maxDelayMs);
    expect(rig.attempts).toBeGreaterThanOrEqual(1);
  });

  it('ignores the network going away, and stops listening once connected', async () => {
    const rig: Rig = leaderThatLostItsSocket();
    rig.network.set(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.attempts).toBe(0);
    rig.reconnect.connected();
    expect(rig.network.listening).toBe(0);
    rig.network.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.attempts).toBe(0);
  });
});
