/**
 * A window whose account was moved to another window kept polling it: every five seconds it read
 * the agent's sessions, then each peer's pause record, and now and then the peer list. The agent
 * refused each request for the session ("Session unavailable to this connection", measured on
 * 0.15.21 with separate browser profiles), in a loop, until the person pressed "Use it here again".
 * Moved away, it asks for nothing about that session; brought back, it polls again.
 *
 * Real: the poll, the connect-all pass, the CID chain. Stood in: the websocket service and the
 * connection manager, which are the agent's socket; each records what was asked of it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ANN: bigint = 393473088516923723n;
const BOB: bigint = 5439985719077042081n;
const asked: string[] = [];

vi.mock('@/lib/websocket-service', () => ({
  websocketService: new Proxy({}, {
    get: (_t: object, name: string | symbol) => async (): Promise<null> => { asked.push(String(name)); return null; },
  }),
}));
vi.mock('@/lib/connection', () => ({
  connectionManager: new Proxy({}, {
    get: (_t: object, name: string | symbol) => async (): Promise<unknown[]> => {
      asked.push(String(name));
      return [{ cid: ANN, username: 'ann', server_address: 's', peer_connections: new Map([[BOB.toString(), { peer_username: 'bob' }]]) }];
    },
  }),
}));

const { instanceManager } = await import('@/lib/multi-instance/instance-manager');
const { AutoConnectState } = await import('../state');
const { refreshFromBackend } = await import('../polling');
const { connectToAllRegisteredPeers } = await import('../connection-logic');
const { movedAway } = await import('@/lib/sessions/moved-away');

// Becoming ann loads her peer lists once (peer-registration-store); that is not a poll.
instanceManager.setCid(ANN);
await new Promise((r: (v: unknown) => void) => { setTimeout(r, 20); });
beforeEach((): void => { asked.length = 0; movedAway.set(null); });

describe('a window the account was moved away from', () => {
  it('asks the agent nothing about it', async () => {
    movedAway.set(ANN);
    await refreshFromBackend(new AutoConnectState(), ANN);
    await connectToAllRegisteredPeers(new AutoConnectState());
    await new Promise((r: (v: unknown) => void) => { setTimeout(r, 10); });
    expect(asked).toEqual([]);
  });

  it('polls again once it is brought back', async () => {
    movedAway.set(ANN);
    movedAway.set(null);
    await refreshFromBackend(new AutoConnectState(), ANN);
    expect(asked).toContain('getActiveSessions');
  });
});
