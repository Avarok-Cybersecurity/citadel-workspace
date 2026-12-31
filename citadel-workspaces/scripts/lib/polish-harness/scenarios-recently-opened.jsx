/**
 * Recently opened and a peer view's live documents, in the file manager: the real top bar, lists,
 * rows and destinations, over a recent store and a transcript that answer as the agent's LocalDB
 * and the messenger's pages do (both are I/O). Where a row goes is shown in the page (the router's
 * address) and what the chat was asked to open is recorded in window.chatOpenAsked: there is no
 * chat on this page to take it.
 *
 *   fm-recent          five rows across a direct chat, a node channel, the scratchpad and a chat no longer listed
 *   fm-recent-empty    nothing opened yet
 *   fm-peer-live-docs  Ada's storage at its top folder, with the live documents shared in the chat above its files
 */
import { useLocation } from 'react-router-dom';
import { RecentlyOpened } from '@/components/file-manager/recent/RecentlyOpened';
import { SharedLiveDocuments } from '@/components/file-manager/recent/SharedLiveDocuments';
import { appChatOpenRequests } from '@/lib/chat/recent/chat-open-request';
import { ADA, GRACE, Screen } from './scenarios-file-manager.jsx';
import { domainNode, workspaceState } from './workspace-state';

const ME = 1n;
const NOW = Date.now();
const MINUTE = 60_000;

window.chatOpenAsked = [];
appChatOpenRequests.subscribe(() => {
  for (const key of ['2', '3', 'node:chan-design', `scratchpad:${ME}`]) {
    const asked = appChatOpenRequests.take(key);
    if (asked) window.chatOpenAsked.push(asked);
  }
});

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address" className="sr-only">{`${pathname}${search}`}</output>;
}

const STATE = workspaceState({
  currentUser: { id: 'me', username: 'me', name: 'Me' },
  nodes: { 'node-design': domainNode({ id: 'node-design', name: 'Design reviews for the north depot bridge', parent_id: 'workspace-root', children: [], metadata: new Uint8Array() }) },
});

const item = (kind, id, title, minutesAgo, place) => ({ kind, id, title, openedAt: NOW - minutesAgo * MINUTE, place });
const RECENT = [
  item('document', 'cdoc-plan', 'Launch plan for the north depot bridge, with the long appendix and every revision', 1, { kind: 'peer', cid: ADA.cid }),
  item('file', 't-survey', 'Site-survey-north-depot.pdf', 12, { kind: 'node', nodeId: 'node-design', channelId: 'chan-design' }),
  item('document', 'cdoc-todo', 'To do', 90, { kind: 'scratchpad', cid: ME }),
  item('document', 'cdoc-budget', 'Budget', 60 * 26, { kind: 'peer', cid: GRACE.cid }),
  item('document', 'cdoc-gone', 'Old notes', 60 * 24 * 9, { kind: 'peer', cid: 99n }),
];

const store = (items) => ({ forChat: () => { throw new Error('the file manager reads, it does not record'); }, across: async () => items });

const transcripts = {
  all: async (peerCid) => (peerCid !== ADA.cid ? [] : [
    { timestamp: NOW - 3 * MINUTE, message_type: 'live_document', document_id: 'cdoc-plan', document_title: 'Launch plan for the north depot bridge, with the long appendix and every revision' },
    { timestamp: NOW - 40 * MINUTE, message_type: 'text' },
    { timestamp: NOW - 60 * 30 * MINUTE, message_type: 'live_document', document_id: 'cdoc-minutes', document_title: 'Meeting minutes' },
  ]),
};

const recentScreen = (items) => () => (
  <Screen state={STATE} recent={<><RecentlyOpened store={store(items)} account={ME} peers={[ADA, GRACE]} /><Address /></>} />
);

export const RECENTLY_OPENED_SCENARIOS = {
  'fm-recent': recentScreen(RECENT),
  'fm-recent-empty': recentScreen([]),
  'fm-peer-live-docs': () => (
    <Screen state={STATE} above={<><SharedLiveDocuments whenEmpty="say" transcripts={transcripts} peerCid={ADA.cid} peers={[ADA, GRACE]} /><Address /></>} />
  ),
};
