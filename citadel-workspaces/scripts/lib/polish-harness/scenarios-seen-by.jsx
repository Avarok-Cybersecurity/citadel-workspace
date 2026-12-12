/**
 * A space's chat where people have read to different places: the real pane over the real node
 * transport, with the server replaced by messages and read cursors held in memory. Six members have
 * read to the newest message (four faces and a "+2" under it), one stopped two messages up, and the
 * newest is the reader's own, so its time and ticks stand right above the row.
 */
import { harnessRecentStore } from '../harness-recent-store.js';
import { useMemo } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { NodeChatHeader } from '@/components/chat/pane/NodeChatHeader';
import { createNodeTransport } from '@/lib/chat/transport/node-transport';
import { groupLog } from '@/lib/chat/transport/group-log';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { createValueStore } from '@/lib/value-store';
import { createChannelSignals } from '@/lib/group-conversations/channel-signals';
import { browserClock } from '@/lib/browser-clock';
import { nodeOpeningPorts } from '@/components/p2p/chat-document/use-chat-documents';
import { harnessTabMemory } from '../harness-tab-memory.js';

const CHANNEL = 'harness-seen-by';
const at = (minutes) => BigInt(new Date().setHours(9, minutes, 0, 0));
/** @returns {import('@/types/workspace-entities').GroupMessage} */
const message = (id, sender, name, content, minutes) => ({
  id, group_id: CHANNEL, sender_id: sender, sender_name: name, message_type: 'Text', content, timestamp: at(minutes),
  reply_to: null, reply_count: 0, mentions: [], edited_at: null,
});
const MESSAGES = [
  message('s1', 'ada', 'Ada Lovelace', 'The release notes are drafted; comments welcome before noon.', 0),
  message('s2', 'grace', 'Grace Hopper', 'Read them. Section two could lose a paragraph.', 2),
  message('s3', 'me', 'Me', 'Agreed, I will trim it.', 4),
  message('s4', 'alan', 'Alan Turing', 'Then it is ready from my side.', 6),
  message('s5', 'me', 'Me', 'Trimmed and pushed. Last call for anything else before I send it to everyone in the space.', 8),
];
const PEOPLE = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Edsger Dijkstra', 'Barbara Liskov', 'Donald Knuth', 'Frances Allen', 'Ken Thompson'];
const usernameOf = (name) => name.split(' ')[0].toLowerCase();
/** @type {import('@/lib/chat/transport/read-receipts').RosterEntry[]} */
const ROSTER = [{ username: 'me', displayName: 'Me', online: true }, ...PEOPLE.map((name) => ({ username: usernameOf(name), displayName: name, online: null }))];
const signals = createChannelSignals();
signals.replaceCursors(CHANNEL, [
  ...['ada', 'grace', 'alan', 'edsger', 'barbara', 'donald'].map((member) => ({ member, upto_message_id: 's5' })),
  { member: 'frances', upto_message_id: 's3' },
]);

const io = {
  log: groupLog(CHANNEL),
  latest: async () => { groupMessagingManager.handleMessagesLoaded(CHANNEL, MESSAGES, false); },
  older: async () => {},
  send: async () => {},
  edit: async () => {},
  remove: async () => {},
  focus: () => () => {},
  react: async () => {},
  markRead: async () => {},
  withdrawRead: async () => {},
  typing: async () => {},
  share: async () => {},
  onDocumentActivity: () => () => {},
  signals: { cursors: () => signals.cursors(CHANNEL), subscribe: (listener) => signals.subscribe(CHANNEL, listener) },
  clearNotices: () => {},
  privacy: () => ({ sendReadReceipts: false, showTypingIndicators: false }),
  // Nothing here shares a file: a call to any of these is a scenario that went somewhere it should not.
  attachments: { send: async () => { throw new Error('the seen-by scenario shares no file'); }, onAnswer: () => () => {}, answerDeadlineMs: 1 },
  readFile: async () => { throw new Error('the seen-by scenario reads no file'); },
  shareFile: async () => { throw new Error('the seen-by scenario shares no file'); },
};

function SeenByChat() {
  const transport = useMemo(() => createNodeTransport({
    channelId: CHANNEL, nodeId: 'harness-node', channelName: 'Release room', self: { cid: 1n, username: 'me', displayName: 'Me' },
    sendGate: createValueStore('harness-gate', /** @type {import('@/components/chat/group-restriction').GroupRestriction} */ ('allowed')), io, mintLocalId: () => `local-${Date.now()}`, now: Date.now,
    roster: createValueStore('harness-roster', /** @type {readonly import('@/lib/chat/transport/read-receipts').RosterEntry[] | null} */ (ROSTER)), clock: browserClock, opening: nodeOpeningPorts('harness-node', () => false), recent: harnessRecentStore, tabMemory: harnessTabMemory,
  }), []);
  return (
    <div style={{ height: '100vh' }} className="bg-background">
      <ConfirmDialogProvider><TooltipProvider>
        <ChatPane apps={null} transport={transport} pause={null}
          header={(status) => <NodeChatHeader rules="" documentShown={status.documentShown} />} titleBarNote={null} />
      </TooltipProvider></ConfirmDialogProvider>
    </div>
  );
}

export const SEEN_BY_SCENARIOS = { 'seen-by': SeenByChat };
