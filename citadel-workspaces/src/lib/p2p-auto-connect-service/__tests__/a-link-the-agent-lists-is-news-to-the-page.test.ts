/**
 * A link the agent lists that the page does not hold is news: the page says it is up.
 *
 * Seen live (owner report 2026-12-20): the chat header read "Offline · Not connected" while the
 * network path dialog, which reads the agent's own path cells, read "Healthy · Server relay · In
 * use". The header's flag moves only on 'p2p-connection-established' / '-lost'. The GetSessions
 * poll merged the agent's links into the auto-connect map without a word, so a link the agent
 * brought back after the page heard it lost (its own redial, a resume) never reached the header.
 *
 * Real: the service, its event wiring, the poll merge. Stood in: the websocket service and the
 * connection manager, which are the WebSocket to the agent.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ALICE: bigint = 9399548604789644783n;
const BOB: bigint = 15630987608599047565n;

let agentLists: bigint[] = [];

vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    sendLocalDBGet: async (_cid: bigint, key: string): Promise<never> => { throw new Error(`Key not found: ${key}`); },
    disconnectP2P: async (): Promise<void> => undefined,
  },
}));

vi.mock('@/lib/connection', () => ({
  connectionManager: {
    getActiveSessions: async (): Promise<unknown[]> => [{
      cid: ALICE, username: 'alice', server_address: 'lab',
      peer_connections: new Map(agentLists.map((p: bigint) => [p.toString(), { peer_username: 'bob' }])),
    }],
  },
}));

const { instanceManager } = await import('@/lib/multi-instance/instance-manager');
const { broadcastChannelService } = await import('@/lib/broadcast-channel-service');
const { p2pAutoConnectService } = await import('../index');
const { eventEmitter } = await import('@/lib/event-emitter');

function established(): bigint[] {
  const heard: bigint[] = [];
  eventEmitter.on('p2p-connection-established', ({ peerCid }: { peerCid: bigint }): void => { heard.push(peerCid); });
  return heard;
}

describe('a link the agent lists', () => {
  beforeEach((): void => {
    agentLists = [];
    vi.spyOn(instanceManager, 'isLeader', 'get').mockReturnValue(true);
    vi.spyOn(broadcastChannelService, 'broadcastStateSync').mockImplementation((): void => {});
    instanceManager.setCid(ALICE);
    p2pAutoConnectService.handlePeerDisconnect(ALICE, BOB);
  });

  it('after the page heard it lost is announced as established', async (): Promise<void> => {
    const heard: bigint[] = established();
    agentLists = [BOB];
    await p2pAutoConnectService.refreshFromBackend(ALICE);
    expect(p2pAutoConnectService.isPeerConnectedForSession(ALICE, BOB)).toBe(true);
    expect(heard).toEqual([BOB]);
  });

  it('already held is not announced again on every poll', async (): Promise<void> => {
    agentLists = [BOB];
    await p2pAutoConnectService.refreshFromBackend(ALICE);
    const heard: bigint[] = established();
    await p2pAutoConnectService.refreshFromBackend(ALICE);
    expect(heard).toEqual([]);
  });

  it('that the agent does not list is not announced', async (): Promise<void> => {
    const heard: bigint[] = established();
    await p2pAutoConnectService.refreshFromBackend(ALICE);
    expect(heard).toEqual([]);
    expect(p2pAutoConnectService.isPeerConnectedForSession(ALICE, BOB)).toBe(false);
  });
});
