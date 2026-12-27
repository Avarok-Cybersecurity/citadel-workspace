/**
 * The direct chat's transport: today's wiring of `P2PChat`'s hooks, moved behind the ports.
 *
 * Messages, status and live documents ride the messenger; files ride the file-transfer service
 * (straight to the peer, or into their storage from the send dialog). Every feature is present.
 */
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import type { TabMemoryStore } from '@/lib/chat/tab-memory/tab-memory-store';
import { conversationKeyOf, type ChatPlace } from '@/lib/chat/recent/chat-place';
import { P2PMessengerManager } from '@/lib/p2p/p2p-messenger-manager';
import type { ChatPeer } from '@/lib/chat/chat-peer';
import { fileTransferService } from '@/lib/file-transfer';
import type { FileTransfer } from '@/lib/file-transfer/types';
import { transferDetails, type FileDetails } from '@/components/layout/sidebar/file-details';
import { eventEmitter } from '@/lib/event-emitter';
import { CDOC_CHAT_COMMAND_EVENT, type CdocChatCommandEvent } from '@/types/cdoc-chat-sync';
import type { OpeningPorts } from '@/components/p2p/chat-document/chat-document-opening';
import { createValueStore } from '@/lib/value-store';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import { agentLinkPreviews } from '@/lib/agent-conversations/link-previews';
import { unsentPlace } from '@/lib/chat/unsent-place';
import type { UnsentPlace } from '@/lib/chat/unsent-messages';
import { chatFeatures } from './features';
import { NO_MESSAGES_YET } from './chat-counterpart';
import { authored, peerHistory } from './peer-history';
import { peerLocalSends, type PeerLocalSends } from './peer-local-sends';
import type { P2PMessage } from '@/lib/p2p/p2p-types';
import type { SendMessageOptions } from '@/lib/p2p/message-sender-types';
import type { MessageSent } from '@/lib/agent-conversations/conversation-events';
import { peerStatus } from './peer-status';
import { openReceivedFile, readReceivedFile, type ReceivedFileOpening, type ReceivedFileRead } from '@/lib/received-files/received-file';
import { MAX_PULLED_FILE_BYTES } from '@/components/file-manager/pulled-file-reader';
import { browserReceivedFileIO } from '@/lib/received-files/received-file-io';
import type { ChatMessage, ChatSelf, ChatTransport, DocumentInvitation, DocumentPort, FileOpening, FilePort, FileSendReceipt, SendPort } from './chat-transport';

/** Kinds that change what the document shows: an awareness record or a hello does not light the tab. */
const ACTIVITY_KINDS: ReadonlySet<string> = new Set<string>(['update', 'diff', 'rename']);

/** What the messenger does with a message the agent already holds. */
function peerStored(messenger: P2PMessengerManager, peer: ChatPeer): Pick<SendPort, 'revise' | 'react' | 'retry'> {
  return {
    revise: {
      edit: (messageId: string, content: string): Promise<void> => messenger.editMessage(peer.cid, messageId, content),
      remove: (messageId: string): Promise<void> => messenger.deleteMessage(peer.cid, messageId),
    },
    react: (messageId: string, emoji: string): Promise<void> => messenger.reactToMessage(peer.cid, messageId, emoji),
    retry: (messageId: string): Promise<void> => messenger.resendMessage(peer.cid, messageId),
  };
}

/** Where a bubble shown at Send gets its id and its time. */
export interface LocalSendIds {
  readonly mintId: () => string;
  readonly now: () => number;
}

/** A conversation with `peer` over the messenger: its sends shown at once, its history with them in it. */
export function peerConversation(messenger: P2PMessengerManager, peer: ChatPeer, self: ChatSelf | null, local: LocalSendIds, place: ChatPlace): PeerLocalSends {
  return peerLocalSends(peerHistory(messenger, peer, self), {
    peerCid: peer.cid,
    self,
    place: (): UnsentPlace | null => unsentPlace(self, conversationKeyOf(place), peer.name),
    send: (recipient: bigint, content: string, options: SendMessageOptions): Promise<P2PMessage> => messenger.sendMessage(recipient, content, options),
    onSent: (listener: (sent: MessageSent) => void): (() => void) => eventEmitter.on<MessageSent>('p2p:message-sent', listener),
    stamp: (message: P2PMessage): ChatMessage => authored(message, self, peer),
    stored: peerStored(messenger, peer),
    mintId: local.mintId,
    now: local.now,
  });
}

function peerFiles(peer: ChatPeer): FilePort {
  const key: string = peer.cid.toString();
  return {
    modes: ['peer', 'their-storage'],
    destination: `End-to-end encrypted. Only you and ${peer.name} can read it.`,
    endToEnd: true,
    dialogKey: key,
    send: async (file: File): Promise<FileSendReceipt> => {
      const id: string = await fileTransferService.sendFile(key, file);
      return { outcome: fileTransferService.getTransfer(id)?.state === 'queued' ? 'held' : 'offered' };
    },
    accept: (transferId: string): Promise<void> => fileTransferService.acceptTransfer(transferId),
    decline: (transferId: string): Promise<void> => fileTransferService.declineTransfer(transferId),
    cancel: (transferId: string): Promise<void> => fileTransferService.cancelTransfer(transferId),
    // Like Slack: the browser downloads the original, under its own name. The file is on the
    // agent's disk; its bytes come over the agent socket (lib/received-files). Only when the agent
    // cannot hand them over does the chat fall back to saying what arrived and where it is kept.
    open: async (transferId: string): Promise<FileOpening> => {
      const transfer: FileTransfer | undefined = fileTransferService.getTransfer(transferId);
      if (!transfer) return { kind: 'unknown' };
      const read: ReceivedFileOpening = await openReceivedFile(transfer, browserReceivedFileIO);
      if (read.kind !== 'unreadable') return { kind: read.kind === 'saved' ? 'downloaded' : 'cancelled' };
      const details: FileDetails = transferDetails(transfer, (cid: string): string | undefined => (cid === key ? peer.name : undefined)).details;
      return { kind: 'unreadable', reason: read.reason, details };
    },
    read: null,
    readTransfer: async (transferId: string): Promise<Uint8Array> => {
      const transfer: FileTransfer | undefined = fileTransferService.getTransfer(transferId);
      if (!transfer) throw new Error('This device has no record of this file.');
      const read: ReceivedFileRead = await readReceivedFile(transfer, browserReceivedFileIO, MAX_PULLED_FILE_BYTES);
      if (read.kind === 'unreadable') throw new Error(read.reason);
      return read.file.bytes;
    },
  };
}

function peerDocuments(messenger: P2PMessengerManager, peer: ChatPeer, opening: OpeningPorts): DocumentPort {
  return {
    sharedWith: `Shared live with ${peer.name}`,
    opening,
    invite: async ({ docId, title, onRecorded }: DocumentInvitation): Promise<void> => {
      await messenger.sendMessage(peer.cid, `Created live document: ${title}`, {
        messageType: 'live_document', documentId: docId, documentTitle: title, onOptimisticAppend: onRecorded,
      });
    },
    onActivity: (listener: (docId: string) => void): (() => void) =>
      eventEmitter.on<CdocChatCommandEvent>(CDOC_CHAT_COMMAND_EVENT, (event: CdocChatCommandEvent): void => {
        if (event.peerCid === peer.cid && ACTIVITY_KINDS.has(event.payload.sync.kind)) listener(event.payload.doc_id);
      }),
  };
}

export interface PeerTransportParams {
  readonly peer: ChatPeer;
  /** Null until the session has a CID. */
  readonly self: ChatSelf | null;
  readonly opening: OpeningPorts;
  /** Where this account's recently opened documents are kept. */
  readonly recent: RecentStore;
  /** Where this account's open tabs are kept on this device. */
  readonly tabMemory: TabMemoryStore;
  readonly local: LocalSendIds;
}

export function createPeerTransport({ peer, self, opening, recent, tabMemory, local }: PeerTransportParams): ChatTransport {
  const messenger: P2PMessengerManager = P2PMessengerManager.getInstance();
  const place: ChatPlace = { kind: 'peer', cid: peer.cid };
  const conversation: PeerLocalSends = peerConversation(messenger, peer, self, local, place);
  const ports: Pick<ChatTransport, 'send' | 'status' | 'files' | 'documents' | 'settings'> = {
    send: conversation.send,
    status: peerStatus(messenger, peer),
    files: peerFiles(peer),
    documents: peerDocuments(messenger, peer, opening),
    settings: { key: peer.cid.toString() },
  };
  return {
    kind: 'peer',
    conversationKey: conversationKeyOf(place),
    self,
    recent: self === null ? null : recent.forChat(self.cid, place),
    tabMemory: self === null ? null : tabMemory.forChat(self.cid, place),
    counterpart: { name: peer.name, username: peer.username, greeting: `Say hello to ${peer.name}. Messages are end-to-end encrypted.`, emptyHeading: NO_MESSAGES_YET },
    features: chatFeatures(ports, {
      markdown: true, readReceipts: true, securityLevel: true, retention: true, optimistic: true, namesSenders: true, deliveryTicks: true,
    }),
    // A direct chat has no roles: whoever is in it may write.
    sendGate: createValueStore<GroupRestriction>(`chat-send-gate:${peer.cid.toString()}`, 'allowed'),
    history: conversation.history,
    ...ports,
    previews: self === null ? null : agentLinkPreviews(self.cid),
    // One reader at the other end, if any: the bubble's own tick says what they have seen.
    seenBy: null,
    // Two parties, so a reactor is either the reader or the peer.
    reactorName: (cid: bigint): string => (self !== null && cid === self.cid ? 'You' : peer.name),
  };
}
