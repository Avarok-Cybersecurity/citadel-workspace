/**
 * Message Sender Types
 *
 * Configuration interface for the MessageSender.
 */

import type { P2PMessage, P2PConversation } from './p2p-types';
import type { P2PAttachment } from '@/types/p2p-types';
import type { MessageType } from '@/types/message-protocol';
import type { LinkCard } from '@/lib/chat/link-card/link-card';
import type { AgentActionDeps } from '../agent-conversations/agent-actions';

export interface SendMessageOptions {
  reply_to?: string;
  mentions?: string[];
  attachments?: P2PAttachment[];
  messageType?: MessageType;
  documentId?: string;
  documentTitle?: string;
  /** The card of a link in the message (lib/chat/link-card). */
  linkCard?: LinkCard | null;
  /**
   * Fired once the agent has stored the message as pending (its Appended event), before the send's
   * own answer. The chat no longer waits for it to draw the bubble or clear the composer: both
   * happen at Send (lib/chat/transport/optimistic-send). A direct chat's next send waits for it, so
   * the agent stores and numbers messages in the order they were typed (peer-local-sends).
   */
  onOptimisticAppend?: () => void;
  /**
   * The request the agent echoes on the stored copy's Appended event. A window that showed the
   * message at Send names it, so the stored copy settles that bubble (lib/chat/transport/peer-local-sends).
   */
  requestId?: string;
}

export interface MessageSenderConfig {
  /** Function to get current CID */
  getCurrentCid: () => Promise<bigint | null>;
  /** Get or create conversation */
  getOrCreateConversation: (peerCid: bigint) => P2PConversation;
  /** Add message to conversation */
  addMessageToConversation: (peerCid: bigint, message: P2PMessage) => Promise<boolean>;
  /**
   * Read a stored message back. The in-memory window is empty after a reload,
   * so a retry that consults only memory can never find its own message.
   */
  findStoredMessage: (peerCid: bigint, messageId: string) => Promise<P2PMessage | null>;
  /** Update message in pages */
  updateMessageInPages: (peerCid: bigint, messageId: string, updates: Partial<P2PMessage>) => Promise<boolean>;
  /** Emit an app-level event (injected so the sender stays free of the emitter). */
  emitEvent: (event: string, data?: unknown) => void;
  /** Notify message listeners */
  notifyMessageListeners: (message: P2PMessage) => void;
  /** Notify message status listeners */
  notifyMessageStatusListeners: (messageId: string, status: P2PMessage['status']) => void;
  /** Check if connected to peer */
  isConnected: (peerCid: bigint) => boolean;
  /** Try to ensure peer is ready (non-blocking) */
  tryEnsurePeerReady: (peerCid: bigint) => Promise<boolean>;
  /** The agent's seam, for an account it hosts (agent-conversations/agent-actions). */
  agent: () => AgentActionDeps;
}
