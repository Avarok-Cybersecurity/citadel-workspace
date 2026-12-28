/**
 * A node channel's transport: an office's or room's chat, held by the workspace server.
 *
 * The server stores every message and mints its id, so history pages come from it and the
 * reader's own message is shown at once and confirmed by the server's copy (pending-group-sends).
 * Markdown rides the wire's `Markdown` type. Who may send is the workspace permission system's
 * answer, passed in live. Reactions are the server's: it attributes the reactor and holds the
 * list on the message. Receipts are derived from the members' read cursors and the roster
 * (read-receipts), and the reader's own cursor and typing go out paced below the server's limits
 * (node-read-cursor, node-status). Live documents are shared by a message naming them and kept on
 * the server beside the node's page (nodeDocuments); files are uploaded to the server under the node
 * and shared the same way (node-files).
 */
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import type { TabMemoryStore } from '@/lib/chat/tab-memory/tab-memory-store';
import { conversationKeyOf, type ChatPlace } from '@/lib/chat/recent/chat-place';
import type { ValueStore } from '@/lib/value-store';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import type { Clock } from '@/lib/host-ports/clock';
import { debugLog } from '@/lib/debug-config';
import { describeFailure } from '@/lib/failure-message';
import { peerDisplayName } from '@/lib/peer-display';
import { chatFeatures, type StatedFeatures } from './features';
import { NO_MESSAGES_YET } from './chat-counterpart';
import { groupHistory, type GroupHistory } from './group-history';
import { pendingGroupSends, type EchoFields, type PendingSends } from './pending-group-sends';
import { unsentPlace } from '@/lib/chat/unsent-place';
import type { UnsentPlace } from '@/lib/chat/unsent-messages';
import { optimisticSend, type OptimisticSend, type Outbound } from './optimistic-send';
import type { NodeChatIO } from './node-chat-io';
import { nodeReact, nodeReadCursor, nodeReceipts, nodeSeenBy, nodeTyping, type Roster } from './node-signals';
import type { ReadCursor } from './node-read-cursor';
import { nodeFiles } from './node-files';
import type { OpeningPorts } from '@/components/p2p/chat-document/chat-document-opening';
import type { ChatMessage, ChatSelf, ChatTransport, DocumentInvitation, DocumentPort, HistoryPort, SendPort, TextSend } from './chat-transport';

export interface NodeTransportParams {
  readonly channelId: string;
  /** The node the channel belongs to, whose files its shares are. */
  readonly nodeId: string;
  /** How the channel's live documents open (nodeOpeningPorts: on the server, beside its node's page). */
  readonly opening: OpeningPorts;
  /** The office's or room's name, as the pane says it ("Shared live with …"). */
  readonly channelName: string;
  readonly self: ChatSelf | null;
  readonly sendGate: ValueStore<GroupRestriction>;
  readonly io: NodeChatIO;
  /** The channel's members, live; null until they are known. */
  readonly roster: Roster;
  readonly clock: Clock;
  /** A local id for a message being sent; the server's copy replaces it. */
  readonly mintLocalId: () => string;
  readonly now: () => number;
  /** Where this account's recently opened documents are kept. */
  readonly recent: RecentStore;
  /** Where this account's open tabs are kept on this device. */
  readonly tabMemory: TabMemoryStore;
}

/**
 * What a node channel can do that no port says. The server holds its messages, so a per-message
 * security level and a retention window are not properties it has.
 */
export const NODE_FEATURES: StatedFeatures = {
  markdown: true, readReceipts: true, securityLevel: false, retention: false, optimistic: true, namesSenders: true, deliveryTicks: true,
};

interface NodeSends { readonly port: SendPort; readonly history: HistoryPort }

/** `pending` holds the reader's unconfirmed copies; null sends and lets the server's copy appear. */
function nodeSend(params: NodeTransportParams, history: GroupHistory, pending: PendingSends | null, place: () => UnsentPlace | null): NodeSends {
  const { io, self } = params;
  const stored: Pick<SendPort, 'revise' | 'react' | 'retry'> = {
    revise: { edit: io.edit, remove: io.remove },
    react: nodeReact(io, self),
    // The server holds every message it took: only a local copy it refused is sent again.
    retry: async (): Promise<void> => undefined,
  };
  if (pending === null) {
    return { history: history.port, port: {
      ...stored,
      text: async ({ content, messageType, reply_to, onRecorded }: TextSend): Promise<void> => {
        await io.send(content, messageType, reply_to);
        onRecorded();
      },
    } };
  }
  const optimistic: OptimisticSend = optimisticSend({
    pending,
    place,
    emit: history.emit,
    draft: ({ content, messageType, reply_to }: Outbound): ChatMessage => {
      if (self === null) throw new Error('This tab has not finished signing in, so the message was not sent.');
      return {
        id: params.mintLocalId(), content, timestamp: params.now(), index: 0, status: 'pending', message_type: messageType,
        ...(reply_to !== null ? { reply_to } : {}),
        author: { own: true, name: self.displayName, username: null }, share: null,
      };
    },
    echo: ({ content, messageType, reply_to }: Outbound): EchoFields => ({ content, reply_to, message_type: messageType === 'markdown' ? 'Markdown' : 'Text' }),
    // The server's echo settles it (group-history): its answer carries no copy.
    wire: { deliver: async (_local: ChatMessage, out: Outbound): Promise<null> => { await io.send(out.content, out.messageType, out.reply_to); return null; } },
    stored,
    refused: 'The server did not take it.',
  });
  return { port: optimistic.port, history: optimistic.withLeftBehind(history.port) };
}

/** The channel's live documents: shared by a message that names them, kept on the workspace server. */
function nodeDocuments(params: NodeTransportParams): DocumentPort {
  return {
    // Where it is kept first, so a narrow strip truncates the channel's name, never that.
    sharedWith: `On the workspace server, shared live with everyone in ${params.channelName}`,
    opening: params.opening,
    invite: async ({ docId, title, onRecorded }: DocumentInvitation): Promise<void> => {
      await params.io.share(docId, title);
      onRecorded();
    },
    onActivity: params.io.onDocumentActivity,
  };
}

export function createNodeTransport(params: NodeTransportParams): ChatTransport {
  const { channelId, channelName, self, io, roster, clock } = params;
  // Receipts and typing are background traffic: a refusal is logged, and the next read or keystroke retries.
  const report = (error: unknown): void => debugLog('NodeTransport', `channel ${channelId}: ${describeFailure(error, 'refused')}`);
  const cursor: ReadCursor = nodeReadCursor(io, self, clock, report);
  // What the transport does follows what it states: optimistic means the reader's copy shows first.
  const pending: PendingSends | null = NODE_FEATURES.optimistic ? pendingGroupSends() : null;
  const history: GroupHistory = groupHistory({
    self, log: io.log, pages: { latest: io.latest, older: io.older }, pending,
    receipts: self === null ? null : nodeReceipts(io, self, roster),
    markRead: cursor.read,
    focus: io.focus,
    clearNotices: io.clearNotices,
  });
  const place: ChatPlace = { kind: 'node', nodeId: params.nodeId, channelId };
  const sends: NodeSends = nodeSend(params, history, pending, (): UnsentPlace | null => unsentPlace(self, conversationKeyOf(place), channelName));
  const ports: Pick<ChatTransport, 'send' | 'status' | 'files' | 'documents' | 'settings'> = {
    send: sends.port, status: nodeTyping(io, self, roster, clock, report), files: nodeFiles(io, params.nodeId), documents: nodeDocuments(params), settings: null,
  };
  return {
    kind: 'node',
    conversationKey: conversationKeyOf(place),
    self,
    recent: self === null ? null : params.recent.forChat(self.cid, place),
    tabMemory: self === null ? null : params.tabMemory.forChat(self.cid, place),
    counterpart: { name: channelName, username: null, greeting: `Start the conversation in ${channelName}. Messages are kept on the workspace server.`, emptyHeading: NO_MESSAGES_YET },
    features: chatFeatures(ports, NODE_FEATURES),
    sendGate: params.sendGate,
    history: sends.history,
    ...ports,
    // The server's message has no field for a card, so one written here has nowhere to go.
    previews: null,
    seenBy: self === null ? null : nodeSeenBy(io, self, roster),
    reactorName: (cid: bigint): string => (self !== null && cid === self.cid ? 'You' : peerDisplayName({ cid })),
  };
}
