/**
 * A peer group's transport: a Citadel message group of registered peers, owned by no node.
 *
 * Its history is the local transcript (the workspace server refuses a group it does not own, so
 * there are no older pages to ask for). Messages, reactions and files ride the peer wire: a file
 * is offered to each member directly. The wire carries no edit, no delete and no message kind,
 * so those ports are absent and the pane offers none of them. A send is shown at Send under the id
 * it goes out with, and the sender's own copy in the transcript settles it. Members tell each other
 * how far they have read over the same wire (group-reads), which places the seen-by faces.
 */
import type { ValueStore } from '@/lib/value-store';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import { peerDisplayName } from '@/lib/peer-display';
import type { GroupMember } from '@/types/group';
import { chatFeatures } from './features';
import { NO_MESSAGES_YET } from './chat-counterpart';
import { groupHistory, type GroupHistory } from './group-history';
import { withSendNotes } from './peer-group-send-notes';
import type { PeerGroupChatIO } from './peer-group-chat-io';
import type { Clock } from '@/lib/host-ports/clock';
import { debugLog } from '@/lib/debug-config';
import { describeFailure } from '@/lib/failure-message';
import { peerGroupReadCursor, peerGroupSeenBy } from './peer-group-signals';
import type { ReadCursor } from './node-read-cursor';
import { unsentPlace } from '@/lib/chat/unsent-place';
import type { UnsentPlace } from '@/lib/chat/unsent-messages';
import { optimisticSend, type OptimisticSend, type Outbound } from './optimistic-send';
import { pendingGroupSends, type EchoFields, type PendingSends } from './pending-group-sends';
import type { ChatMessage, ChatSelf, ChatTransport, FileOpening, FilePort, FileSendReceipt } from './chat-transport';

export interface PeerGroupTransportParams {
  readonly groupId: string;
  readonly groupName: string;
  readonly self: ChatSelf | null;
  readonly sendGate: ValueStore<GroupRestriction>;
  readonly io: PeerGroupChatIO;
  /** Paces the reader's read position (peer-group-signals). */
  readonly clock: Clock;
  /** The id of a message being sent, minted at Send and kept by the members' copies. */
  readonly mintId: () => string;
  readonly now: () => number;
}

/** Sends shown at Send under the message id the members will get; that copy arriving in the log settles them. */
function peerGroupSend(io: PeerGroupChatIO, history: GroupHistory, pending: PendingSends, self: ChatSelf | null, mintId: () => string, now: () => number, place: () => UnsentPlace | null): OptimisticSend {
  return optimisticSend({
    pending,
    place,
    emit: history.emit,
    draft: ({ content, reply_to }: Outbound): ChatMessage => ({
      id: mintId(), content, timestamp: now(), index: 0, status: 'pending', message_type: 'text',
      ...(reply_to !== null ? { reply_to } : {}),
      author: { own: true, name: self?.displayName ?? 'You', username: null }, share: null,
    }),
    // A group the workspace server carries echoes with its own id: that copy settles it by its words.
    echo: ({ content, reply_to }: Outbound): EchoFields => ({ content, reply_to, message_type: 'Text' }),
    wire: { deliver: async (local: ChatMessage, out: Outbound): Promise<null> => { await io.send(local.id, out.content, out.reply_to); return null; } },
    // The peer wire carries no edit or delete, and the server keeps no failed copy to resend.
    stored: { revise: null, react: io.react, retry: async (): Promise<void> => undefined },
    refused: 'Your Citadel agent did not take it. Check the connection and retry.',
  });
}

function peerGroupFiles(io: PeerGroupChatIO, groupName: string): FilePort {
  return {
    modes: ['members'],
    destination: `Offered to each member of ${groupName} directly, encrypted end to end.`,
    endToEnd: true,
    dialogKey: null,
    send: async (file: File): Promise<FileSendReceipt> => { await io.share(file); return { outcome: 'offered' }; },
    // A member's copy arrives as an ordinary offer in their chat with the sender.
    accept: (transferId: string): Promise<void> => io.transfers.acceptTransfer(transferId),
    decline: (transferId: string): Promise<void> => io.transfers.declineTransfer(transferId),
    cancel: (transferId: string): Promise<void> => io.transfers.cancelTransfer(transferId),
    // Each member's copy is opened from their chat with the sender, where its offer arrived.
    open: async (): Promise<FileOpening> => ({ kind: 'unknown' }),
    read: null,
    readTransfer: null,
  };
}

export function createPeerGroupTransport({ groupId, groupName, self, sendGate, io, clock, mintId, now }: PeerGroupTransportParams): ChatTransport {
  // A read position is background traffic: a refusal is logged, and the next read retries.
  const report = (error: unknown): void => debugLog('PeerGroupTransport', `group ${groupId}: ${describeFailure(error, 'refused')}`);
  const cursor: ReadCursor = peerGroupReadCursor(io, self, clock, report);
  const memberName: (cid: bigint) => string = (cid: bigint): string => peerDisplayName({ cid, username: io.members().find((m: GroupMember): boolean => m.cid === cid)?.username });
  const pending: PendingSends = pendingGroupSends();
  const history: GroupHistory = groupHistory({
    self, log: io.log, pages: { latest: io.restore, older: null }, pending, receipts: null,
    markRead: (): void => { io.markRead(); cursor.read(); }, focus: io.focus,
    // The group's unread count is its notice; reading the messages clears it.
    clearNotices: io.markRead,
  });
  const conversationKey: string = `peer-group:${groupId}`;
  const sends: OptimisticSend = peerGroupSend(io, history, pending, self, mintId, now, (): UnsentPlace | null => unsentPlace(self, conversationKey, groupName));
  const ports: Pick<ChatTransport, 'send' | 'status' | 'files' | 'documents' | 'settings'> = {
    send: sends.port, status: null, files: peerGroupFiles(io, groupName), documents: null, settings: null,
  };
  return {
    kind: 'peer-group',
    conversationKey,
    self,
    // A member's copy of a file is opened from their chat with the sender, and a group has no documents.
    recent: null,
    // Only its Messages tab: a group has no documents, so there is no other tab to remember.
    tabMemory: null,
    counterpart: { name: groupName, username: null, greeting: `Start the conversation in ${groupName}. Messages are end-to-end encrypted.`, emptyHeading: NO_MESSAGES_YET },
    features: chatFeatures(ports, { markdown: false, readReceipts: false, securityLevel: false, retention: false, optimistic: true, namesSenders: true, deliveryTicks: true }),
    sendGate,
    history: withSendNotes(sends.withLeftBehind(history.port), groupId, memberName),
    ...ports,
    // The group wire carries plain text and nothing beside it.
    previews: null,
    seenBy: self === null ? null : peerGroupSeenBy(io, self),
    // Named from the group's own member list, the way the avatars are, so a reactor reads the same here as in the sidebar.
    reactorName: (cid: bigint): string => {
      if (self !== null && cid === self.cid) return 'You';
      return memberName(cid);
    },
  };
}
