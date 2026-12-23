/**
 * Every media open carries this session's current relay servers.
 *
 * A connection's relay credentials were the ones its PeerConnect carried, and
 * expire within the hour; a call placed later sent none, so on a network that
 * lets only a relay through (a VPN, a corporate firewall) the agent looked for
 * a path with no usable relay and the call never started. A PathPending answer
 * is asked again while the two look for a path, so it is not logged as a
 * refusal each time.
 *
 * Mocked: the WebSocket service singleton, which is the socket itself. The
 * request/response plumbing and the event emitter run as in production.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance, type Mock } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import type { PeerTurnConfig } from 'citadel-workspace-client-ts';

interface MediaOpenRequest { MediaOpen: { request_id: string; turn?: PeerTurnConfig } }

const wire: { sent: MediaOpenRequest[]; reply: (requestId: string) => Record<string, unknown> } = vi.hoisted(() => ({
  sent: [] as MediaOpenRequest[],
  reply: (): Record<string, unknown> => ({}),
}));

vi.mock('@/lib/websocket-service', (): { websocketService: { sendRequest: (request: MediaOpenRequest) => Promise<void> } } => ({
  websocketService: {
    sendRequest: async (request: MediaOpenRequest): Promise<void> => {
      wire.sent.push(request);
      queueMicrotask((): void => eventEmitter.emit('websocket-message', wire.reply(request.MediaOpen.request_id)));
    },
  },
}));
vi.mock('@/lib/p2p/message-send-operations', (): { sendP2PCommand: Mock } => ({ sendP2PCommand: vi.fn() }));

import { WebSocketCallTransport } from '../websocket-call-transport';
import type { MessageSenderConfig } from '@/lib/p2p/message-sender-types';
import type { TurnSource } from '@/lib/ice-servers/peer-connect-turn';

const RELAY: PeerTurnConfig = {
  ice_servers: [{ urls: ['turns:turn.example:443?transport=tcp'], username: 'u', credential: 'c' }],
  expires_at: 1_790_000_000n,
  policy: 'fallback',
};

function transport(relayFor: TurnSource): WebSocketCallTransport {
  return new WebSocketCallTransport({
    selfCid: 1n,
    senderConfig: { getCurrentCid: async (): Promise<bigint> => 1n } as MessageSenderConfig,
    relayFor,
  });
}

const opened = (requestId: string): Record<string, unknown> => ({ MediaSessionOpened: { cid: 1n, peer_cid: 7n, request_id: requestId } });

let warn: MockInstance<typeof console.warn>;
beforeEach((): void => {
  wire.sent = [];
  wire.reply = opened;
  warn = vi.spyOn(console, 'warn').mockImplementation((): undefined => undefined);
});
afterEach((): void => { warn.mockRestore(); });

describe('a media open', () => {
  it("carries the session's current relay servers", async () => {
    const asked: bigint[] = [];
    await transport(async (cid: bigint): Promise<PeerTurnConfig> => { asked.push(cid); return RELAY; }).openSession(7n, { takeOver: true, callId: null });

    expect(asked).toEqual([1n]);
    expect(wire.sent[0].MediaOpen.turn).toBe(RELAY);
  });

  it('leaves the field off when the session has no relay', async () => {
    await transport(async (): Promise<null> => null).openSession(7n, { takeOver: true, callId: null });

    expect('turn' in wire.sent[0].MediaOpen).toBe(false);
  });

  it('still opens, without a relay, and says so, when the relay cannot be had', async () => {
    await transport(async (): Promise<never> => { throw new Error('the workspace did not answer'); }).openSession(7n, { takeOver: true, callId: null });

    expect('turn' in wire.sent[0].MediaOpen).toBe(false);
    expect(warn).toHaveBeenCalledWith('[Call]', 'opening without relay servers:', 'the workspace did not answer');
  });

  it('does not log a PathPending answer as a refusal: it is asked again', async () => {
    wire.reply = (requestId: string): Record<string, unknown> => ({
      MediaSessionFailed: { cid: 1n, peer_cid: 7n, message: 'still looking', refusal: 'PathPending', request_id: requestId },
    });

    await expect(transport(async (): Promise<null> => null).openSession(7n, { takeOver: true, callId: null })).rejects.toThrow('PathPending');

    expect(warn).not.toHaveBeenCalled();
  });
});
