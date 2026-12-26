/**
 * Accepting a registration sends one PeerRegister and waits for its answer. Every answer the agent
 * gives it carries the request's id (`requests/peer/register.rs`), so nothing else is its answer.
 *
 * The wait used to settle on any PeerConnectNotification to this session, from any peer, and on
 * any PeerRegisterSuccess / PeerConnectSuccess naming the peer, whichever session it was for. The
 * leader tab processes every session's PeerConnectSuccess, and a peer re-dialling a link sends
 * them unasked. Settled early, the wait stopped listening: the accept's own refusal was never
 * heard, and the caller went on as though the peer had been accepted.
 */
import { describe, it, expect, vi } from 'vitest';
import { eventEmitter } from '../../event-emitter';
import { waitForAcceptResponse } from '../accept-matcher';

vi.mock('../../websocket/request-response', (): Record<string, unknown> => ({
  // The socket-loss wrapper is not what is under test; pass the promise through.
  failOnSocketLoss: (_label: string, promise: Promise<void>): Promise<void> => promise,
}));

const REQ: 'req-accept-own' = 'req-accept-own';
const PEER: bigint = 42n;
const OTHER_PEER: bigint = 43n;
const SELF: bigint = 7n;
const OTHER_SESSION: bigint = 8n;

const NOT_ITS_ANSWER: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['a PeerConnectNotification to this session from another peer',
    { PeerConnectNotification: { cid: SELF, peer_cid: OTHER_PEER, request_id: 'theirs' } }],
  ['a PeerConnectNotification from the peer to this session, sent when it dialled',
    { PeerConnectNotification: { cid: SELF, peer_cid: PEER, request_id: 'theirs' } }],
  ['another session\'s PeerConnectSuccess with the same peer',
    { PeerConnectSuccess: { cid: OTHER_SESSION, peer_cid: PEER, request_id: 'another-tab' } }],
  ['a PeerConnectSuccess for the peer with no request id, sent unasked',
    { PeerConnectSuccess: { cid: SELF, peer_cid: PEER, request_id: undefined } }],
  ['another session\'s PeerRegisterSuccess with the same peer',
    { PeerRegisterSuccess: { cid: OTHER_SESSION, peer_cid: PEER, request_id: 'another-tab' } }],
];

describe('an accept waits for the answer to its own request', () => {
  it.each(NOT_ITS_ANSWER)('is not settled by %s, and still hears its own refusal', async (_what, message) => {
    const settled: Promise<void> = waitForAcceptResponse(REQ, PEER);

    eventEmitter.emit('websocket-message', message);
    eventEmitter.emit('websocket-message', {
      PeerRegisterFailure: { request_id: REQ, cid: SELF, message: 'the peer withdrew the request' },
    });

    await expect(settled).rejects.toThrow('the peer withdrew the request');
  });

  it('is settled by its own PeerRegisterSuccess', async () => {
    const settled: Promise<void> = waitForAcceptResponse(REQ, PEER);

    eventEmitter.emit('websocket-message', { PeerRegisterSuccess: { request_id: REQ, cid: SELF, peer_cid: PEER } });

    await expect(settled).resolves.toBeUndefined();
  });

  it('is settled by its own PeerConnectSuccess', async () => {
    const settled: Promise<void> = waitForAcceptResponse(REQ, PEER);

    eventEmitter.emit('websocket-message', { PeerConnectSuccess: { request_id: REQ, cid: SELF, peer_cid: PEER } });

    await expect(settled).resolves.toBeUndefined();
  });
});
