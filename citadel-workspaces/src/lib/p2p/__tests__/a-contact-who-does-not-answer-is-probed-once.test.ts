/**
 * The readiness probe (CheckState) used to ride the same reliable queue as the person's messages:
 * a contact whose device did not answer cost one more queued probe on every send, and a probe the
 * agent refused (the queue full) aborted the send itself, so the message never reached the agent.
 * The probe now goes plain, straight onto the live link, but the two behaviours still hold: a
 * probe that cannot go never stops the message, and an unanswered contact is probed once.
 *
 * Real: the sender, the plain send operation, the probe manager and the agent request path
 * (requests.ts over requestResponse). Stood in: the socket beneath it (answering as the agent
 * does), the websocket service's plain send (refusing as a lost link does, or recording), and the
 * auto-connect and registration services, which dial through the WASM client.
 *
 * Controls: rethrow in `tryEnsurePeerReady` → the first case fails; drop the `unanswered`
 * check in `tryEnsurePeerReady` → the second does.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MessageSender, type MessageSenderConfig } from '../message-sender';
import { CheckStateManager } from '../checkstate-manager';
import { registerConversationSender } from '../../agent-conversations/requests';
import { websocketService } from '../../websocket-service';
import { eventEmitter } from '../../event-emitter';
import { p2pAutoConnectService } from '../../p2p-auto-connect-service';
import { p2pRegistrationService } from '../../p2p-registration-service';
import type { AgentActionDeps } from '../../agent-conversations/agent-actions';
import type { P2PMessage } from '../p2p-types';
import type { P2PCommand } from '@/types/p2p-commands';

const ME: bigint = 91n;
const BOB: bigint = 92n;
// Short: each case waits out the probe's timeout once.
const PROBE_TIMEOUT_MS: number = 20;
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
    sendPlain: (peer: bigint, command: P2PCommand) => sender.trySendPlainCommand(peer, command),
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
  vi.spyOn(websocketService, 'sendP2PMessageBytes').mockImplementation(async (): Promise<void> => {
    asked.push('Message');
    if (probeAnswer === 'refuse') throw new Error('Peer connection for 92 not found');
  });
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, Record<string, unknown>];
    asked.push(variant);
    queueMicrotask(() => eventEmitter.emit('websocket-message', { ConversationUpdated: { request_id: body.request_id, cid: ME, peer_cid: BOB, message: stored() } }));
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('a contact whose device does not answer the readiness probe', () => {
  it('still has the message handed to the agent when the probe is refused', async () => {
    probeAnswer = 'refuse';
    await rig().sender.sendMessage(BOB, 'hi');
    expect(asked).toEqual(['Message', 'ConversationSend']);
  });

  it('is probed once until it connects again, not once per message', async () => {
    probeAnswer = 'silence';
    const { sender, checks } = rig();
    await sender.sendMessage(BOB, 'one');
    await sender.sendMessage(BOB, 'two');
    await sender.sendMessage(BOB, 'three');
    expect(asked.filter((v: string) => v === 'Message')).toHaveLength(1);
    expect(asked.filter((v: string) => v === 'ConversationSend')).toHaveLength(3);

    checks.clearPeerReadyState(BOB);
    await sender.sendMessage(BOB, 'four');
    expect(asked.filter((v: string) => v === 'Message')).toHaveLength(2);
  });
});
