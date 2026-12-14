/**
 * WebSocket Service - Request Sending
 *
 * Core request dispatch logic for leader/follower architecture.
 * Leader sends directly via WebSocket; follower proxies through leader.
 */

import { debugLog } from '../debug-config';
import { instanceManager, instanceChannel, instanceInboundRouter } from '../multi-instance';
import type { WebSocketServiceCore } from './core';
import type { AckResult } from '@/lib/multi-instance/outbound-queue-types';
import { agentRequestsOf, sendOnTheLeaderClient } from './agent-requests';
import { heldAtLeader } from '../multi-instance/group-hold-gate';
import { ANSWERED_BY_ACK } from '../multi-instance/routing-rules';

/**
 * SINGLE-WEBSOCKET ARCHITECTURE: Send a request to the internal service.
 * - Leader: Sends directly via WebSocket
 * - Follower: Proxies through leader via BroadcastChannel
 */
/**
 * The `request_id` inside the request payload, if it has one.
 *
 * Requests are single-key objects — `{ GetSessions: { request_id, ... } }` — and
 * the internal service echoes that id on the response.
 */
function embeddedRequestId(request: Record<string, unknown>): string | undefined {
  const [payload] = Object.values(request);
  if (payload === null || typeof payload !== 'object') return undefined;
  const id: unknown = (payload as Record<string, unknown>).request_id;
  return typeof id === 'string' ? id : undefined;
}

/** A follower's request is out of this tab once it is with the leader; the leader's ack follows. */
interface Handed {
  readonly ackFromLeader: Promise<void> | null;
}

/**
 * Queued at the call, before any await (agent-requests.ts): requests made while the transport is
 * still being chosen go out once it is, in the order they were made, and exactly once.
 *
 * A follower's turn ends when its request is handed to the leader, not when the leader acks:
 * promoted, this tab becomes that leader, and its own queue sends the replayed request -- behind
 * a turn still waiting for that ack, it never would.
 */
export async function sendRequest(
  service: WebSocketServiceCore,
  request: Record<string, unknown>,
  requestId?: string
): Promise<void> {
  let handed: Handed = { ackFromLeader: null };
  await agentRequestsOf(service).submit(async (): Promise<void> => { handed = await sendInTurn(service, request, requestId); });
  await handed.ackFromLeader;
}

async function sendInTurn(service: WebSocketServiceCore, request: Record<string, unknown>, requestId: string | undefined): Promise<Handed> {
  const messageType: string = Object.keys(request)[0] || 'unknown';
  debugLog('WebSocketService', `_sendRequest: isLeader=${instanceManager.isLeader}, leaderId=${instanceManager.leaderId}, instanceId=${instanceManager.instanceId}, msgType=${messageType}`);

  if (instanceManager.isLeader) {
    debugLog('WebSocketService', `[Leader] Sending ${messageType} directly`);
    // The answer comes back to THIS tab, whatever session it names. Untracked, it fell to
    // CID routing: a claim the leader made for a follower's session was answered to the
    // follower, and the leader timed out on a claim that had succeeded (seen live).
    const ownId: string | undefined = requestId ?? embeddedRequestId(request);
    if (ownId !== undefined) instanceInboundRouter.registerPendingRequest(ownId, instanceManager.instanceId, messageType);
    if (heldAtLeader(request, instanceManager.instanceId)) return { ackFromLeader: null };
    await sendOnTheLeaderClient(service, request);
    return { ackFromLeader: null };
  }
  debugLog('WebSocketService', `[Follower] Proxying ${messageType} through leader ${instanceManager.leaderId}`);
  // Key the leader's pending map on the id the RESPONSE will carry.
  //
  // A fresh UUID here is a DIFFERENT id from the `request_id` embedded in the
  // payload, and the internal service echoes the embedded one. So the leader's
  // routeByRequestId missed, routeByCid got null (GetSessions replies with
  // cid 0, which is falsy), and the response was processed locally on the
  // leader — a tab with no such pending request — while the follower waited
  // out its timeout.
  //
  // Connect and Register work from followers precisely because they pass
  // their embedded requestId through explicitly. Deriving it here fixes every
  // sendMessage()-based flow at once rather than one more call site.
  const id: string = requestId ?? embeddedRequestId(request) ?? crypto.randomUUID();

  if (!ANSWERED_BY_ACK.has(messageType)) instanceInboundRouter.registerPendingRequest(id, instanceManager.instanceId, messageType);

  const ackFromLeader: Promise<void> = instanceChannel.sendToLeader(request, id).then((result: AckResult): void => {
    if (result.status === 'error') {
      debugLog('WebSocketService', `Follower proxy failed for ${messageType}: ${result.error}`);
      throw new Error(`Leader failed to send request: ${result.error}`);
    }
    debugLog('WebSocketService', `[Follower] Request ${messageType} proxied successfully`);
  });
  return { ackFromLeader };
}
