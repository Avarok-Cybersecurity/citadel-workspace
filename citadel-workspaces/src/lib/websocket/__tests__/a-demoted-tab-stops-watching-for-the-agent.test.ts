/**
 * Only the leader watches for an installed agent.
 *
 * The watch starts with the leader's client, and a demoted tab kept probing: closeLeaderClient
 * never stopped it, and the handover it would trigger does nothing outside the leader. So every
 * tab that had ever led kept dialling loopback, each probe that timed out logging "WebSocket is
 * closed before the connection is established".
 *
 * Nor does a follower keep the browser's copy of the accounts: that holds the store's lock, and the
 * tab that leads now needs it.
 *
 * Drives the real WebSocketInitialization and the real leadership listener, through the event a
 * demotion emits. Mocked, each for a stated reason:
 * - multi-instance: its channel is a BroadcastChannel (absent in jsdom); this test emits the
 *   demotion itself.
 * - the watch's stop and the copy's end, as spies over the real module: whether the stop silences the watch is
 *   installed-agent-watch.test.ts's subject; here it is whether demotion reaches it. Starting a
 *   real watch needs a desktop browser with the in-page agent built, which jsdom is not.
 */
import { describe, expect, it, vi } from 'vitest';

const stops: { count: number; letGo: number } = vi.hoisted(() => ({ count: 0, letGo: 0 }));

vi.mock('../../multi-instance', () => ({
  instanceManager: { isLeader: false, leaderId: 'other', instanceId: 'me' },
  leaderOutboundHandler: { setWebSocketSendFunction: vi.fn() },
  instanceChannel: { send: vi.fn(), relinquishLeadership: vi.fn() },
}));
vi.mock('../../mobile-onboarding/resolve-agent-transport', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  stopWatchingForInstalledAgent: (): void => { stops.count += 1; },
  letGoOfTheInstalledAgent: (): void => { stops.letGo += 1; },
}));

const { WebSocketInitialization } = await import('../initialization');
const { ReconnectBackoff, AGENT_RECONNECT_BACKOFF, systemClock } = await import('../reconnect-backoff');
const { eventEmitter } = await import('../../event-emitter');

describe('a tab that stops leading', () => {
  it('stops its watch for an installed agent, and lets the browser’s copy go', async () => {
    const init: InstanceType<typeof WebSocketInitialization> = new WebSocketInitialization({
      agentEndpoints: [{ id: 'installed-agent', kind: 'websocket', url: 'ws://agent.test/ws' }],
      onClientCreated: (): void => {},
      onClientReset: (): void => {},
      releaseSession: (): void => {},
      reconnectBackoff: new ReconnectBackoff(AGENT_RECONNECT_BACKOFF, systemClock),
      reopen: async (): Promise<void> => undefined,
    });
    init.registerLeadershipListener();
    const before: number = stops.count;
    eventEmitter.emit('instance:leader-changed', { isLeader: false, leaderId: 'other' });
    await vi.waitFor(() => { expect(stops.count).toBe(before + 1); });
    expect(stops.letGo).toBe(1);
  });
});
