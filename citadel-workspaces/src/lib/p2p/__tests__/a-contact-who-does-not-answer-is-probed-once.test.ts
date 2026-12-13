/**
 * The readiness probe (CheckState) rides the same reliable queue as the person's messages. A
 * contact whose device does not answer used to cost one more queued probe on every send, and a
 * probe the agent refused (the queue full) aborted the send itself: the message never reached
 * the agent, so it was neither stored nor retryable from the conversation.
 *
 * Real: the sender, the probe manager and the agent request path (requests.ts over
 * requestResponse). Stood in: the socket beneath it (answering as the agent does) and the
 * auto-connect and registration services, which dial through the WASM client.
 *
 * Controls: rethrow in `tryEnsurePeerReady` → the first case fails; drop the `unanswered`
 * check in `tryEnsurePeerReady` → the second does.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MessageSender, type MessageSenderConfig } from '../message-sender';
import { CheckStateManager } from '../checkstate-manager';
import { agentConversations, registerConversationSender } from '../../agent-conversations/requests';
import { eventEmitter } from '../../event-emitter';
import { p2pAutoConnectService } from '../../p2p-auto-connect-service';
import { p2pRegistrationService } from '../../p2p-registration-service';
import type { AgentActionDeps } from '../../agent-conversations/agent-actions';
import type { P2PMessage } from '../p2p-types';

const ME: bigint = 91n;
const BOB: bigint = 92n;
// Short: each case waits out the probe's timeout once.
const PROBE_TIMEOUT_MS: number = 20;
const REFUSED: string = 'ILM refused the message: Not sent: 1024 messages are waiting for one of this contact\'s devices.';
const asked: string[] = [];
let probeAnswer: 'refuse' | 'silence' = 'refuse';

const agent = (): AgentActionDeps => ({
  ownCid: async () => ME, securityLevel: async () => 'Standard', findMessage: async () => null,
  onEvent: () => () => undefined, now: () => 1, keepsNotesToSelf: async () => true,
});
const stored = (): P2PMessage => ({ id: 'm1', content: 'hi', sender_cid: ME, recipient_cid: BOB, timestamp: 1, index: 1, status: 'failed', message_type: 'text' });

function rig(): { sender: MessageSender; checks: CheckStateManager } {
  const checks: CheckStateManager = new CheckStateManager({
    timeout: PROBE_TIMEOUT_MS,
    sendToP2P: (peer: bigint, bytes: Uint8Array) => agentConversations.sendReliable(ME, peer, bytes, 'Standard', null),
    getCurrentCid: async () => ME,
    getLastMessageIndex: () => 0,
  });
  const sender: MessageSender = new MessageSender({
    getCurrentCid: async () => ME, isConnected: () => true, agent,
    tryEnsurePeerReady: (peer: bigint) => checks.tryEnsurePeerReady(peer),
  } as unknown as MessageSenderConfig);
  return { sender, checks };
}

beforeEach(() => {
  asked.length = 0;
  vi.spyOn(p2pRegistrationService, 'isPeerRegistered').mockReturnValue(true);
  vi.spyOn(p2pAutoConnectService, 'isPeerConnected').mockResolvedValue(true);
  vi.spyOn(p2pAutoConnectService, 'ensurePeerConnectedInBackground').mockResolvedValue(undefined as never);
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, Record<string, unknown>];
    asked.push(variant);
    if (variant === 'SendReliable') {
      if (probeAnswer === 'refuse') queueMicrotask(() => eventEmitter.emit('websocket-message', { MessageSendFailure: { request_id: body.request_id, cid: ME, message: REFUSED } }));
      else queueMicrotask(() => eventEmitter.emit('websocket-message', { SendReliableAccepted: { request_id: body.request_id, cid: ME, peer_cid: BOB } }));
      return;
    }
    queueMicrotask(() => eventEmitter.emit('websocket-message', { ConversationUpdated: { request_id: body.request_id, cid: ME, peer_cid: BOB, message: stored() } }));
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('a contact whose device does not answer the readiness probe', () => {
  it('still has the message handed to the agent when the probe is refused', async () => {
    probeAnswer = 'refuse';
    await rig().sender.sendMessage(BOB, 'hi');
    expect(asked).toEqual(['SendReliable', 'ConversationSend']);
  });

  it('is probed once until it connects again, not once per message', async () => {
    probeAnswer = 'silence';
    const { sender, checks } = rig();
    await sender.sendMessage(BOB, 'one');
    await sender.sendMessage(BOB, 'two');
    await sender.sendMessage(BOB, 'three');
    expect(asked.filter((v: string) => v === 'SendReliable')).toHaveLength(1);
    expect(asked.filter((v: string) => v === 'ConversationSend')).toHaveLength(3);

    checks.clearPeerReadyState(BOB);
    await sender.sendMessage(BOB, 'four');
    expect(asked.filter((v: string) => v === 'SendReliable')).toHaveLength(2);
  });
});
