/**
 * A direct message's notice is read when the message is.
 *
 * The agent is the only writer of a conversation: reading it (in this window, another window, the
 * catch-up read when the window comes to the front) marks each message `read` and announces the
 * change to every window as an `Updated` event, then the conversation's count as `MetadataChanged`
 * (kernel/conversations/outbound_more.rs `mark_read`). The notice reads the message it names
 * (`sourceId`); a message the window no longer holds answers through the conversation's count,
 * which is zero once everything in it is read.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { NotificationType, type Notification } from '@/lib/notification-service/types';
import { registerNoticeReadSource, type NoticeReadSource } from '@/lib/notification-service/notice-reads';
import type { P2PConversation, P2PMessage } from './p2p-types';

export interface PeerNoticeDeps {
  conversation(peerCid: bigint): P2PConversation | undefined;
  subscribe(onChange: () => void): () => void;
}

/** The peer a direct message's notice is about, or null for any other notice. */
function peerOf(notice: Notification): bigint | null {
  if (notice.type !== NotificationType.MESSAGE || notice.data?.groupId !== undefined) return null;
  const peer: unknown = notice.data?.peerCid;
  return typeof peer === 'string' && /^\d+$/.test(peer) ? BigInt(peer) : null;
}

export function peerNoticeRead(notice: Notification, conversation: PeerNoticeDeps['conversation']): boolean | null {
  const peer: bigint | null = peerOf(notice);
  if (peer === null) return null;
  const held: P2PConversation | undefined = conversation(peer);
  if (held === undefined) return null;
  const message: P2PMessage | undefined = held.messages.find((m: P2PMessage): boolean => m.id === notice.sourceId);
  if (message !== undefined) return message.status === 'read';
  return held.unreadCount === 0 ? true : null;
}

export function peerNoticeReads(deps: PeerNoticeDeps): NoticeReadSource {
  return {
    readStates: (notices: readonly Notification[]): ReadonlyMap<string, boolean> => {
      const reads: Map<string, boolean> = new Map<string, boolean>();
      for (const notice of notices) {
        const read: boolean | null = peerNoticeRead(notice, deps.conversation);
        if (read !== null) reads.set(notice.id, read);
      }
      return reads;
    },
    subscribe: deps.subscribe,
  };
}

/** What the conversation events announce when a message's or a conversation's read state moves. */
const READ_EVENTS: readonly string[] = [
  'p2p:message-updated', 'p2p:conversation-updated', 'p2p:messages-loaded', 'p2p:conversation-cleared', 'p2p:message-deleted',
];

export function onPeerReadEvents(onChange: () => void): () => void {
  const stops: Array<() => void> = READ_EVENTS.map((event: string): (() => void) => eventEmitter.on(event, onChange));
  return (): void => { for (const stop of stops) stop(); };
}

/** The messenger's source: its conversations, told of changes by the conversation events. */
export function registerPeerNoticeReads(conversation: PeerNoticeDeps['conversation']): () => void {
  return registerNoticeReadSource(peerNoticeReads({ conversation, subscribe: onPeerReadEvents }));
}
