/**
 * Where a chat opens and what a bubble's menu does: the real pane over the real node transport,
 * a channel of thirty messages held in memory (the harness has no workspace server), and the
 * reader's read mark seeded into the real IndexedDB store before the pane mounts.
 *
 *   chat-ux-unread  the mark is on m21: m22..m29 (eight, from others) are unread.
 *   chat-ux-read    the mark is on the newest: nothing is unread.
 *
 * m18 is a markdown picture served late (the check holds its response), above the unread part,
 * so "no jump when an image resolves" is measured where it matters. Reacting goes through the
 * real fold (groupMessagingManager.handleReactionChanged), so chips come from production code.
 * `window.harnessArrive(text)` delivers a new message, as the response handler would.
 */
import { useEffect, useMemo, useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { createNodeTransport } from '@/lib/chat/transport/node-transport';
import { groupLog } from '@/lib/chat/transport/group-log';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { createValueStore } from '@/lib/value-store';
import { createChannelSignals } from '@/lib/group-conversations/channel-signals';
import { browserClock } from '@/lib/browser-clock';
import { nodeOpeningPorts } from '@/components/p2p/chat-document/use-chat-documents';
import { dbDelete, dbPut } from '@/lib/storage-utils';
import { readMarkKey } from '@/lib/chat/read-marks/read-mark-store';
import { EMOJI_USAGE_KEY } from '@/lib/reactions/emoji-usage-store';
import { harnessRecentStore } from '../harness-recent-store.js';
import { harnessTabMemory } from '../harness-tab-memory.js';
import { AppZoneContext } from '@/components/office/app-zone/app-zone-environment';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { rootZoneEnv } from '@/test/root-zone-env';
import { installOf } from '@/test/app-install-fixture';
import { NOTES_LISTING, POLL_LISTING } from './scenarios-app-store.jsx';

const CHANNEL = 'chat-ux';
const SELF = { cid: 1n, username: 'me', displayName: 'Me' };
const START = new Date().setHours(9, 0, 0, 0);
const SENDERS = [['ada', 'Ada Lovelace'], ['grace', 'Grace Hopper']];
const LINES = [
  'Morning. The second run of the engine is scheduled for noon.',
  'I will bring the punched cards for the Bernoulli numbers.',
  'Can someone confirm the room is booked?',
  'Booked until three. We have the long table.',
  'The tables from yesterday need a second pair of eyes before we publish them.',
];

/** @returns {import('@/types/workspace-entities').GroupMessage} */
function message(i) {
  const own = i === 10;
  const [sender, name] = own ? ['me', 'Me'] : SENDERS[i % 2];
  const picture = i === 18;
  return {
    id: `m${i}`, group_id: CHANNEL, sender_id: sender, sender_name: name,
    message_type: /** @type {import('@/types/workspace-entities').GroupMessage['message_type']} */ (picture ? 'Markdown' : 'Text'),
    content: picture ? 'The chart from the last run:\n\n![Run chart](/late-chart.png)' : `${LINES[i % LINES.length]} (${i})`,
    timestamp: BigInt(START + i * 60_000), reply_to: null, reply_count: 0, mentions: [], edited_at: null,
  };
}
const MESSAGES = Array.from({ length: 30 }, (_, i) => message(i));
const MARKS = { 'chat-ux-unread': 21, 'chat-ux-read': 29 };

const signals = createChannelSignals();
/** @type {import('@/lib/chat/transport/node-chat-io').NodeChatIO} */
const io = {
  log: groupLog(CHANNEL),
  latest: async () => { groupMessagingManager.handleMessagesLoaded(CHANNEL, MESSAGES, false); },
  older: async () => {},
  send: async () => {},
  edit: async () => {},
  remove: async () => {},
  focus: () => () => {},
  react: async (messageId, emoji, on) => {
    groupMessagingManager.handleReactionChanged(CHANNEL, messageId, { emoji, reactorCid: SELF.cid, at: Date.now(), active: on });
  },
  markRead: async () => {},
  withdrawRead: async () => {},
  typing: async () => {},
  share: async () => {},
  onDocumentActivity: () => () => {},
  signals: { cursors: () => signals.cursors(CHANNEL), subscribe: (listener) => signals.subscribe(CHANNEL, listener) },
  clearNotices: () => {},
  privacy: () => ({ sendReadReceipts: false, showTypingIndicators: false }),
  // Nothing here sends a file: the wire answers nobody and reading a file is never asked for.
  attachments: { send: async () => {}, onAnswer: () => () => {}, answerDeadlineMs: 1000 },
  readFile: async (file) => new Uint8Array(await file.arrayBuffer()),
  shareFile: async () => {},
};

let arrivals = 0;
/** @type {Window & { harnessArrive?: (text: string) => void }} */ (window).harnessArrive = (text) => {
  arrivals += 1;
  groupMessagingManager.handleNewMessage(CHANNEL, { ...message(1), id: `new${arrivals}`, content: text, timestamp: BigInt(Math.max(Date.now(), START + 3_600_000 + arrivals)) });
};

/** A direct chat with Ada that has one app installed into it, Quick Poll: its tab sits beside Messages. */
const WITH_ADA = { kind: 'chat', chat: { kind: 'peer_chat', peer: 'ada' } };
const POLL_KERNEL = new FakeAppsKernel({
  me: SELF.username, visible: [POLL_LISTING], hidden: [],
  installs: [installOf('dev.example.poll', { PeerChat: { members: [SELF.username, 'ada'] } }, { id: 'poll' })], permissions: new Set(), disabled: new Set(),
});

/** Sticky Notes added to the chat with ada, its side panel kept on. */
const NOTES_KERNEL = new FakeAppsKernel({
  me: SELF.username, visible: [NOTES_LISTING], hidden: [],
  installs: [installOf('dev.example.notes', { PeerChat: { members: [SELF.username, 'ada'] } }, { id: 'notes' })], permissions: new Set(), disabled: new Set(),
});

function ChatUx({ markAt, apps, kernel = POLL_KERNEL }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const mark = { messageId: `m${markAt}`, at: START + markAt * 60_000 };
    // A fresh device each load: no reaction history, and the mark this scenario is about.
    Promise.all([dbDelete('keyValue', EMOJI_USAGE_KEY), dbPut('keyValue', readMarkKey(SELF.cid, `node:${CHANNEL}`), mark)])
      .then(() => setReady(true));
  }, [markAt]);
  const transport = useMemo(() => createNodeTransport({
    channelId: CHANNEL, nodeId: 'harness-node', channelName: 'Engine room', self: SELF,
    sendGate: createValueStore('harness-gate', /** @type {import('@/components/chat/group-restriction').GroupRestriction} */ ('allowed')), io, mintLocalId: () => `local-${Date.now()}`, now: Date.now,
    roster: createValueStore('harness-roster', /** @type {readonly import('@/lib/chat/transport/read-receipts').RosterEntry[] | null} */ ([])), clock: browserClock, opening: nodeOpeningPorts('harness-chat-ux', () => false), recent: harnessRecentStore, tabMemory: harnessTabMemory,
  }), []);
  if (!ready) return null;
  return (
    // Short where it opens on the unread: eight one-line messages must be more than it can show, at any width.
    <div style={{ height: markAt < MARKS['chat-ux-read'] ? 'min(100vh, 460px)' : '100vh' }} className="bg-background">
      <ConfirmDialogProvider><TooltipProvider>
        {apps === null
          ? <ChatPane apps={null} transport={transport} pause={null} header={() => null} titleBarNote={null} />
          // No app runtime in the harness: the tab's place and the pane it opens are what is measured.
          : <AppZoneContext.Provider value={rootZoneEnv(kernel, SELF.username)}><ChatPane apps={apps} transport={transport} pause={null} header={() => null} titleBarNote={null} /></AppZoneContext.Provider>}
      </TooltipProvider></ConfirmDialogProvider>
    </div>
  );
}

export const CHAT_UX_SCENARIOS = Object.fromEntries(
  [...Object.entries(MARKS).map(([name, markAt]) => [name, () => <ChatUx markAt={markAt} apps={null} />]),
    ['chat-ux-app-tab', () => <ChatUx markAt={MARKS['chat-ux-read']} apps={WITH_ADA} />],
    ['chat-ux-side-panel', () => <ChatUx markAt={MARKS['chat-ux-read']} apps={WITH_ADA} kernel={NOTES_KERNEL} />]],
);
