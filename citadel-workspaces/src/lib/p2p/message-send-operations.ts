/**
 * Message Send Operations
 *
 * Low-level P2P command sending and raw message operations.
 */

import type { P2PCommand } from '@/types/p2p-types';
import {
  createMessagingLayerCommand,
  createMessageAckCommand,
  serializeP2PCommand,
} from '@/types/p2p-types';
import type { MessagingLayer } from '@/types/messaging-layer';
import { websocketService } from '../websocket-service';
import { p2pAutoConnectService } from '../p2p-auto-connect-service';
import type { MessageSenderConfig } from './message-sender-types';
import { debugLog } from '@/lib/debug-config';
import type { P2PConversation } from '@/lib/p2p/p2p-types';
import { chatAdvancedSettings, type ChatSecurityLevel } from './chat-advanced-settings';
import { compressionHintFor } from './compression-hints';
import type { CompressionHint } from 'citadel-workspace-client-ts';
import { noteAutomaticSendFailure } from './automatic-send-failure';
import { errorName } from '@/lib/bug-report/connection-trace';
import { automaticFrameOf, mustTravel, type AutomaticFrame } from './delivery-class';

/** A layer addressed to a peer, with the sender it goes from. */
interface LayerCommand {
  senderCid: bigint;
  command: P2PCommand;
}

async function layerCommand(config: MessageSenderConfig, recipient_cid: bigint, layer: MessagingLayer): Promise<LayerCommand> {
  const currentCid: bigint | null = await config.getCurrentCid();
  if (!currentCid) {
    throw new Error('Not connected to server');
  }

  await p2pAutoConnectService.ensurePeerConnectedInBackground(recipient_cid);

  const conversation: P2PConversation = config.getOrCreateConversation(recipient_cid);
  const command: P2PCommand = createMessagingLayerCommand(layer, currentCid, recipient_cid, conversation.lastMessageIndex);
  return { senderCid: currentCid, command };
}

/**
 * Send a raw MessagingLayer message to a peer reliably (used by FileTransferService)
 */
export async function sendRawMessage(
  config: MessageSenderConfig,
  recipient_cid: bigint,
  layer: MessagingLayer
): Promise<void> {
  const { senderCid, command }: LayerCommand = await layerCommand(config, recipient_cid, layer);
  await sendP2PCommand(config, recipient_cid, command, senderCid);
  debugLog('MessageSendOperations', `[P2P] Sent raw message type=${layer.type} to ${recipient_cid.toString().slice(0, 8)}...`);
}

/**
 * Send traffic nobody typed -- typing, presence, the readiness probe, receipts, call liveness --
 * straight onto the live link: `InternalServiceRequest::Message`, no ILM queue, no retry. Late it
 * is worthless, and queued it filled the 1024 frames each contact device's queue holds ahead of
 * the person's own messages. Same CBOR command on the wire as the reliable road.
 *
 * Never throws: a failure is noted (automatic-send-failure.ts), not shown; trySendPlainCommand
 * says whether the frame was handed to the agent. The agent's own refusal arrives later, as a
 * failure of an automatic frame (send-failure.ts). A kind that must arrive is refused here
 * (delivery-class.ts): that is a wrong call, not a failed send.
 */
export async function sendPlainCommand(
  config: MessageSenderConfig,
  peerCid: bigint,
  command: P2PCommand,
  sender_cid?: bigint
): Promise<void> {
  const frame: AutomaticFrame = automaticFrameOf(command);
  try {
    await handPlain(config, peerCid, command, frame, sender_cid);
  } catch (error) {
    noteAutomaticSendFailure(peerCid, frame, errorName(error), error, Date.now());
  }
}

/** sendPlainCommand for the one caller that acts on a failure (the readiness probe): whether it went. */
export async function trySendPlainCommand(
  config: MessageSenderConfig,
  peerCid: bigint,
  command: P2PCommand
): Promise<boolean> {
  const frame: AutomaticFrame = automaticFrameOf(command);
  try {
    await handPlain(config, peerCid, command, frame);
    return true;
  } catch (error) {
    noteAutomaticSendFailure(peerCid, frame, errorName(error), error, Date.now());
    return false;
  }
}

async function handPlain(config: MessageSenderConfig, peerCid: bigint, command: P2PCommand, frame: AutomaticFrame, sender_cid?: bigint): Promise<void> {
  const currentCid: bigint | null = sender_cid ?? await config.getCurrentCid();
  if (!currentCid) throw new Error('Not connected to server');
  await websocketService.sendP2PMessageBytes(currentCid, peerCid, serializeP2PCommand(command), frame);
}

/** A presence or typing layer on the plain road; see sendPlainCommand. */
export async function sendPlainMessage(config: MessageSenderConfig, recipient_cid: bigint, layer: MessagingLayer): Promise<void> {
  let built: LayerCommand;
  try {
    built = await layerCommand(config, recipient_cid, layer);
  } catch (error) {
    noteAutomaticSendFailure(recipient_cid, layer.type, errorName(error), error, Date.now());
    return;
  }
  await sendPlainCommand(config, recipient_cid, built.command, built.senderCid);
}

/**
 * Send a message acknowledgment
 */
export async function sendMessageAck(
  config: MessageSenderConfig,
  messageId: string,
  ackType: 'delivered' | 'read' | 'failed',
  peerCid: bigint,
  sender_cid?: bigint
): Promise<void> {
  debugLog('MessageSendOperations', '[P2P] sendMessageAck:', {
    ack_type: ackType,
    message_id: messageId.slice(0, 8),
    to_peer: peerCid.toString().slice(0, 10),
  });
  // A receipt is automatic: it goes plain (sendPlainCommand), never into the ILM queue.
  const command: P2PCommand = createMessageAckCommand(messageId, ackType);
  await sendPlainCommand(config, peerCid, command, sender_cid);
}

/** Send at the chat's level, on every send, rather than leaving it unset. */
export async function sendAtChatLevel(
  currentCid: bigint,
  peerCid: bigint,
  bytes: Uint8Array,
  compressionHint?: CompressionHint
): Promise<void> {
  // Dormant today: no control sets a level above Standard, because the pinned
  // SDK does not honour one -- see ChatSettingsAdvanced.
  const level: ChatSecurityLevel = (await chatAdvancedSettings.get(currentCid, peerCid)).securityLevel;
  await websocketService.sendP2PMessageReliable(currentCid, peerCid, bytes, level, compressionHint);
}

/**
 * Send a P2P command to a peer
 */
export async function sendP2PCommand(
  config: MessageSenderConfig,
  peerCid: bigint,
  command: P2PCommand,
  sender_cid?: bigint
): Promise<void> {
  // The queue keeps and retries what it is given: a kind worth nothing late never enters it.
  mustTravel(command, 'reliable');
  const currentCid: bigint | null = sender_cid || await config.getCurrentCid();
  if (!currentCid) {
    throw new Error('Not connected to server');
  }

  const messageBytes: Uint8Array<ArrayBufferLike> = serializeP2PCommand(command);

  debugLog('MessageSendOperations', `[P2P] *** sendP2PCommand *** from ${currentCid.toString().slice(0, 8)}... to ${peerCid.toString().slice(0, 8)}... (${messageBytes.length} bytes)`);

  debugLog('MessageSendOperations', `[P2P] *** Calling websocketService.sendP2PMessageReliable(${currentCid.toString().slice(0, 8)}..., ${peerCid.toString().slice(0, 8)}..., ...)`);
  await sendAtChatLevel(currentCid, peerCid, messageBytes, compressionHintFor(command));
  debugLog('MessageSendOperations', `[P2P] *** websocketService.sendP2PMessageReliable completed successfully ***`);
}
