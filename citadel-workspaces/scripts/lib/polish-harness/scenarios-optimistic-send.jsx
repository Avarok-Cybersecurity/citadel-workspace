/**
 * Sending in each kind of chat, with the far end slow or refusing: the real pane and composer over
 * each kind's real send code (the direct chat's peerConversation, createPeerGroupTransport,
 * createNodeTransport). Only the wire past the window is replaced, by one that answers after
 * ANSWER_MS or refuses: the agent for a direct message and a peer group, the workspace server for a
 * channel. `send-<kind>-slow` stores and answers late, in the order the agent does (the request's
 * `p2p:message-sent`, the announcement, then the answer); `send-<kind>-refused` refuses outright.
 */
import { useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { peerConversation } from '@/lib/chat/transport/peer-transport';
import { createPeerGroupTransport } from '@/lib/chat/transport/peer-group-transport';
import { createNodeTransport } from '@/lib/chat/transport/node-transport';
import { chatFeatures } from '@/lib/chat/transport/features';
import { groupLog } from '@/lib/chat/transport/group-log';
import { browserLocalSendIds } from '@/lib/chat/transport/browser-local-send-ids';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { deliverPeerGroupMessage } from '@/lib/group-conversations/peer-group-delivery';
import { eventEmitter } from '@/lib/event-emitter';
import { createValueStore } from '@/lib/value-store';
import { browserClock } from '@/lib/browser-clock';
import { nodeOpeningPorts } from '@/components/p2p/chat-document/use-chat-documents';
import { harnessRecentStore } from '../harness-recent-store.js';
import { harnessTabMemory } from '../harness-tab-memory.js';

/** How long the far end takes to answer: the delay the timing check is made against. */
export const ANSWER_MS = 2000;
export const REFUSAL = 'Permission denied: SendMessages required';
const SELF = { cid: 1n, username: 'me', displayName: 'Me' };
const ADA = { cid: 2n, name: 'Ada Lovelace', username: 'ada' };
const later = () => new Promise((resolve) => { setTimeout(resolve, ANSWER_MS); });
const off = () => () => {};

/** The messenger past which the agent stores and sends; `refuses` refuses every send, `held` is the stored history. */
function slowMessenger(refuses, held = /** @type {import('@/lib/p2p').P2PMessage[]} */ ([])) {
  const heard = new Set();
  let stored = 0;
  return {
    waitForReady: async () => {}, syncConnectionsFromBackend: async () => {}, getConversationMetadata: async () => (held.length === 0 ? null : { latestPage: 0 }),
    loadLatestMessages: async () => held, loadMessagePage: async () => null, getConversation: () => ({ messages: [] }),
    earlierMessages: async () => 'AllHere', onMessageStatusChange: off, setActiveConversation: () => {}, markMessagesAsRead: async () => {},
    onMessage: (listener) => { heard.add(listener); return () => { heard.delete(listener); }; },
    editMessage: async () => {}, deleteMessage: async () => {}, reactToMessage: async () => {}, resendMessage: async () => {},
    sendMessage: async (recipient, content, options) => {
      await later();
      if (refuses) throw new Error(REFUSAL);
      stored += 1;
      const message = { id: `stored-${stored}`, content, sender_cid: SELF.cid, recipient_cid: recipient, timestamp: Date.now(), index: stored, status: 'sent', message_type: options.messageType ?? 'text' };
      eventEmitter.emit('p2p:message-sent', { peerCid: recipient, message, requestId: options.requestId });
      for (const listener of [...heard]) listener(message);
      return message;
    },
  };
}

export function directTransport(refuses, held = /** @type {import('@/lib/p2p').P2PMessage[]} */ ([])) {
  const conversation = peerConversation(/** @type {never} */ (slowMessenger(refuses, held)), ADA, SELF, browserLocalSendIds, { kind: 'peer', cid: ADA.cid });
  const ports = { send: conversation.send, status: null, files: null, documents: null, settings: null };
  return {
    kind: /** @type {const} */ ('peer'), conversationKey: `harness-send-dm-${refuses}`, self: SELF,
    counterpart: { name: ADA.name, username: ADA.username, greeting: `Say hello to ${ADA.name}.`, emptyHeading: null },
    features: chatFeatures(ports, { markdown: true, readReceipts: true, securityLevel: false, retention: false, optimistic: true, namesSenders: true, deliveryTicks: true }),
    sendGate: createValueStore(`harness-send-gate-dm-${refuses}`, /** @type {import('@/components/chat/group-restriction').GroupRestriction} */ ('allowed')),
    history: conversation.history, ...ports, recent: null, tabMemory: null, previews: null, seenBy: null, reactorName: () => ADA.name,
  };
}

const none = async () => {};
function groupTransport(refuses) {
  const groupId = `1:${refuses ? 8 : 9}`;
  return createPeerGroupTransport({
    groupId, groupName: 'Friends', self: SELF, clock: browserClock, ...browserLocalSendIds,
    sendGate: createValueStore(`harness-send-gate-group-${refuses}`, /** @type {import('@/components/chat/group-restriction').GroupRestriction} */ ('allowed')),
    io: {
      log: groupLog(groupId), restore: none, react: none, share: none, markRead: () => {}, focus: off,
      send: async (messageId, content, reply_to) => {
        await later();
        if (refuses) throw new Error(REFUSAL);
        deliverPeerGroupMessage({ groupId, messageId, senderId: '1', senderName: 'You', content, timestamp: Date.now(), reply_to: reply_to ?? undefined });
      },
      members: () => [], subscribeMembers: off, reads: { cursors: () => new Map(), subscribe: off }, sendRead: none,
      privacy: () => ({ sendReadReceipts: false }), holdsForAway: () => false,
      transfers: { acceptTransfer: none, declineTransfer: none, cancelTransfer: none },
    },
  });
}

function channelTransport(refuses) {
  const channelId = `harness-send-channel-${refuses}`;
  let stored = 0;
  return createNodeTransport({
    channelId, nodeId: 'harness-send-node', channelName: 'Engine room', self: SELF, now: Date.now, clock: browserClock,
    mintLocalId: () => `local-${crypto.randomUUID()}`, opening: nodeOpeningPorts('harness-send-node', () => false), recent: harnessRecentStore, tabMemory: harnessTabMemory,
    sendGate: createValueStore(`harness-send-gate-channel-${refuses}`, /** @type {import('@/components/chat/group-restriction').GroupRestriction} */ ('allowed')),
    roster: createValueStore('harness-send-roster', /** @type {readonly import('@/lib/chat/transport/read-receipts').RosterEntry[] | null} */ ([])),
    io: {
      log: groupLog(channelId), latest: none, older: none, edit: none, remove: none, focus: off, react: none, markRead: none,
      withdrawRead: none, typing: none, share: none, onDocumentActivity: off, clearNotices: () => {},
      // No file is sent in these scenarios.
      attachments: { send: none, onAnswer: off, answerDeadlineMs: 1000 }, readFile: async () => new Uint8Array(), shareFile: none,
      signals: { cursors: () => new Map(), subscribe: off }, privacy: () => ({ sendReadReceipts: false, showTypingIndicators: false }),
      send: async (content, kind, reply_to) => {
        await later();
        if (refuses) throw new Error(REFUSAL);
        stored += 1;
        groupMessagingManager.handleNewMessage(channelId, {
          id: `server-${stored}`, group_id: channelId, sender_id: 'me', sender_name: 'Me', message_type: kind === 'markdown' ? 'Markdown' : 'Text',
          content, timestamp: BigInt(Date.now()), reply_to, reply_count: 0, mentions: [], edited_at: null,
        });
      },
    },
  });
}

function SendScenario({ make }) {
  const transport = useMemo(make, [make]);
  return (
    <div style={{ height: '100vh' }} className="bg-background">
      <ConfirmDialogProvider><TooltipProvider>
        <ChatPane apps={null} transport={transport} pause={null} header={() => null} titleBarNote={null} />
      </TooltipProvider></ConfirmDialogProvider>
    </div>
  );
}

/** A direct chat with a notice up, as after signing in: the toast stays, so where it lies can be measured. */
function SendUnderAToast() {
  useEffect(() => { const id = toast.success('Connected!', { description: 'Now viewing auditowner', duration: Infinity }); return () => { toast.dismiss(id); }; }, []);
  return <><SendScenario make={directTransport} /><Toaster /></>;
}

const MAKERS = {
  dm: directTransport, group: groupTransport, channel: channelTransport,
};
export const SEND_KINDS = Object.keys(MAKERS);
export const SEND_SCENARIOS = { 'send-dm-under-a-toast': SendUnderAToast, ...Object.fromEntries(Object.entries(MAKERS).flatMap(([kind, make]) => {
  const slow = () => make(false);
  const refused = () => make(true);
  return [[`send-${kind}-slow`, () => <SendScenario make={slow} />], [`send-${kind}-refused`, () => <SendScenario make={refused} />]];
})) };
