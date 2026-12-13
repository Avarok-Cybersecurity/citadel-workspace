/**
 * A follower keeps a route only for a request whose answer will come back under that id. Its
 * workspace requests and its question about what the agent hosts are answered by the leader's
 * ack (leader-proxy-handlers.ts); the route it kept for each, under a fresh UUID, was never
 * claimed and stayed until the five-minute sweep. A GetSessions sent through the leader comes back
 * under its own id, so its route stays.
 *
 * Mocked, because neither exists without a browser: the instance manager (this tab follows) and
 * the channel to the leader (it acks at once). The router, sendRequest, the workspace operations
 * and the capabilities question are the real ones.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/multi-instance/instance-manager', async (importOriginal: () => Promise<typeof import('@/lib/multi-instance/instance-manager')>) => {
  const { instanceManagerWith }: typeof import('@/test/instance-manager-double') = await import('@/test/instance-manager-double');
  const real: typeof import('@/lib/multi-instance/instance-manager') = await importOriginal();
  return { ...real, instanceManager: instanceManagerWith(real.instanceManager, {
    isLeader: false, instanceId: 'follower-tab', leaderId: 'leader-tab',
    findInstanceByCid: (): string | null => null, findInstancesByCid: (): string[] => [], registerInstance: (): void => {},
  }) };
});

import { instanceChannel, instanceInboundRouter } from '@/lib/multi-instance';
import type { AckResult } from '@/lib/multi-instance/outbound-queue-types';
import { WorkspaceOperations } from '@/lib/websocket/workspace-operations';
import { askLeaderForCapabilities } from '../module-init';
import { sendRequest } from '../send-request';
import { GROUP_HOLD } from '@/lib/multi-instance/group-holds';
import { transportReadiness } from '@/lib/mobile-onboarding/transport-readiness';
import type { WebSocketServiceCore } from '../core';

const service: WebSocketServiceCore = { init: async (): Promise<void> => {}, client: null } as unknown as WebSocketServiceCore;
const workspace: WorkspaceOperations = new WorkspaceOperations({
  init: async (): Promise<void> => {},
  getClient: (): never => { throw new Error('a follower has no client of its own'); },
  enqueue: async (): Promise<void> => { throw new Error('a follower does not queue on a client'); },
});

beforeEach(() => {
  transportReadiness.ready('loopback');
  vi.spyOn(instanceChannel, 'sendToLeader').mockImplementation(async (): Promise<AckResult> => ({ status: 'processed', data: {} }));
});

describe('the routes a follower keeps', () => {
  it('keeps none for a workspace request or the capabilities question', async () => {
    const before: ReadonlyMap<string, number> = instanceInboundRouter.pendingKinds();
    await workspace.sendWorkspaceRequest(7n, { ListNodes: {} }, null);
    await askLeaderForCapabilities();
    expect(instanceChannel.sendToLeader).toHaveBeenCalledTimes(2);
    expect(instanceInboundRouter.pendingKinds(), 'routes kept for answers that never come under their id').toEqual(before);
  });

  it('keeps none for a group hold, which the leader keeps and acks', async () => {
    const before: ReadonlyMap<string, number> = instanceInboundRouter.pendingKinds();
    await sendRequest(service, { [GROUP_HOLD]: { cid: 7n, group_key: { cid: 5n, mgid: 9n } } });
    expect(instanceChannel.sendToLeader).toHaveBeenLastCalledWith({ [GROUP_HOLD]: { cid: 7n, group_key: { cid: 5n, mgid: 9n } } }, expect.any(String));
    expect(instanceInboundRouter.pendingKinds(), 'a route kept for a hold no agent answer will claim').toEqual(before);
  });

  it('keeps one for a GetSessions, whose answer comes back under its id', async () => {
    const before: number = instanceInboundRouter.pendingKinds().get('GetSessions') ?? 0;
    await sendRequest(service, { GetSessions: { request_id: 'follower-sessions-1' } });
    expect(instanceInboundRouter.pendingKinds().get('GetSessions')).toBe(before + 1);
  });
});
