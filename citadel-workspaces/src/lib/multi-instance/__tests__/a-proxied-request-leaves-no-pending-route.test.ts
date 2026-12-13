/**
 * The leader keeps a route for each request a window sends through it, keyed on the id the
 * agent's answer will carry, and drops it when that answer arrives. A request the leader answers
 * itself, with its ack, gets no agent answer under that id: a follower's workspace request (the
 * agent answers it to the session, by cid) and its question about what the agent hosts. Their
 * routes stayed until the five-minute sweep. A second window of B's (Compute Pool, UI run
 * 49035675806) left 70 on each load, and B's leader carried up to 231.
 *
 * The probe is `pendingKinds()`: what the leader still holds a route for, by request type. The
 * cross-tab transports are doubled as in a-key-challenge-reaches-the-window-that-asked.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { eventEmitter } from '../../event-emitter';

const channel: { requestCidReport: Mock; forwardToInstance: Mock; broadcast: Mock } =
  vi.hoisted(() => ({ requestCidReport: vi.fn(), forwardToInstance: vi.fn(), broadcast: vi.fn() }));
const manager: {
  instanceId: string; isLeader: boolean; findInstanceByCid: Mock; findInstancesByCid: () => string[];
  getAllInstances: Mock; registerInstance: Mock;
} = vi.hoisted(() => ({
  instanceId: 'leader-tab', isLeader: true, findInstanceByCid: vi.fn(() => null), findInstancesByCid: (): string[] => [],
  getAllInstances: vi.fn(() => []), registerInstance: vi.fn(),
}));
vi.mock('../instance-channel', () => ({ instanceChannel: channel }));
vi.mock('../instance-manager', () => ({ instanceManager: manager }));

import { instanceInboundRouter } from '../instance-inbound-router';

/** A follower's request as the leader's channel hands it over (channel-messaging.ts). */
const fromFollower = (requestId: string, payload: Record<string, unknown>): void => {
  eventEmitter.emit('channel:outbound-request', { requestId, senderInstanceId: 'window-2', payload });
};

describe('the routes a leader holds for a follower', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventEmitter.emit('instance:leader-changed', { isLeader: true, leaderId: 'leader-tab' });
  });

  it('holds none for what it answers with its ack', () => {
    const before: ReadonlyMap<string, number> = instanceInboundRouter.pendingKinds();
    fromFollower('ws-1', { __workspaceRequestProxy: true, cid: '7', request: { ListNodes: {} }, wireRequestId: null });
    fromFollower('caps-1', { __agentCapabilitiesProxy: true });
    fromFollower('hold-1', { __GroupHold: { cid: 7n, group_key: { cid: 5n, mgid: 9n } } });
    expect(instanceInboundRouter.pendingKinds(), 'routes held for requests no agent answer will ever claim').toEqual(before);
  });

  it('holds one for an agent request until its answer comes back under that id', () => {
    fromFollower('sessions-1', { GetSessions: { request_id: 'sessions-1' } });
    expect(instanceInboundRouter.pendingKinds().get('GetSessions')).toBe(1);
    instanceInboundRouter.routeMessage({ GetSessionsResponse: { request_id: 'sessions-1', cid: 0n, sessions: [] } });
    expect(instanceInboundRouter.pendingKinds().get('GetSessions') ?? 0).toBe(0);
    expect(channel.forwardToInstance.mock.calls.map((c: unknown[]) => c[0])).toEqual(['window-2']);
  });
});
