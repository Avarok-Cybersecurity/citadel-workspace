/**
 * An auto-accept is finished by the time the agent confirms it, whether or not
 * the request list can be stored.
 *
 * `acceptRegistrationRequest` registers back with the peer, then removes the
 * pending request from the store, then announces the accept and dials. The
 * removal ends in a write, and a write to a key whose read failed is refused —
 * correctly. The refusal rejected out of the removal and the accept stopped
 * there: no `p2p:registration-accepted`, no dial. In CI that surfaced as
 *
 *     [P2PRegistrationService] a held notification could not be handled
 *     Error: Refusing to write pending: 'pending_peer_requests_<cid>' …
 *
 * Real: the store, the registration service, auto-connect, the event bus.
 * Faked: `websocketService`, the agent boundary. Its LocalDB cannot be read.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h: { sent: Array<Record<string, unknown>> } = vi.hoisted(
  (): { sent: Array<Record<string, unknown>> } => ({ sent: [] }),
);

vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    sendMessage: vi.fn(async (m: Record<string, unknown>): Promise<void> => {
      if (!(await import('@/test-utils/local-db-answers')).answerLocalDB(m, 'unreadable')) h.sent.push(m);
    }),
    claimSession: vi.fn((): Promise<void> => Promise.resolve()),
    sendLocalDBGet: vi.fn((): Promise<never> => Promise.reject(new Error('LocalDB request timed out'))),
    sendLocalDBSet: vi.fn((): Promise<void> => Promise.resolve()),
    openP2PConnection: vi.fn((): Promise<void> => Promise.resolve()),
    getClient: vi.fn((): null => null),
  },
}));

import '@/lib/peer-registration-store';
import { acceptRegistrationRequest } from '@/lib/p2p-registration-service/connection';
import { handleWebSocketMessage, type RegistrationContext } from '@/lib/p2p-registration-service/registration';
import { instanceManager } from '@/lib/multi-instance';
import { eventEmitter } from '@/lib/event-emitter';
import type { Peer, PendingRequestEntry } from '@/lib/p2p-registration-service/types';

const ME: bigint = 8n;
const PEER: bigint = 63n;

function context(pending: Map<string, PendingRequestEntry>): RegistrationContext {
  return {
    pendingRequests: pending, allPeers: new Map<bigint, Peer>(), registeredPeers: new Map<bigint, Peer>(),
    outgoingRegistrations: new Set<bigint>(), incomingRegistrations: new Set<bigint>(),
    handleIncomingRegistration: async (): Promise<void> => undefined,
  };
}

beforeEach((): void => {
  h.sent = [];
  vi.spyOn(instanceManager, 'isLeader', 'get').mockReturnValue(true);
  instanceManager.setCid(ME);
});

describe('an auto-accept whose store cannot write', () => {
  // The announcement and the dial are one step (`afterPeerAccepted`); the
  // announcement is what is observed, since auto-connect's own pause rules
  // decide whether this environment's dial goes out.
  it('still reaches the step that announces the accept and dials the peer', async () => {
    const heard: unknown[] = [];
    const off: () => void = eventEmitter.on('p2p:registration-accepted', (e: unknown): void => { heard.push(e); });
    const pending: Map<string, PendingRequestEntry> = new Map<string, PendingRequestEntry>();

    const done: Promise<void> = acceptRegistrationRequest(PEER, 'bob', pending);
    let requestId: string = '';
    await vi.waitFor((): void => {
      const frame: Record<string, unknown> | undefined = h.sent
        .map((m) => m.PeerRegister as Record<string, unknown> | undefined)
        .find((r) => r?.peer_cid === PEER);
      expect(frame).toBeDefined();
      requestId = frame!.request_id as string;
    });
    handleWebSocketMessage({ PeerRegisterSuccess: { request_id: requestId, cid: ME, peer_cid: PEER } } as never, context(pending));

    await expect(done).resolves.toBeUndefined();
    off();
    expect(heard).toEqual([{ peerCid: PEER, peerUsername: 'bob' }]);
  });
});
