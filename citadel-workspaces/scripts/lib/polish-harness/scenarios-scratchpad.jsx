/**
 * The scratchpad as it is shown (ScratchpadPane): the real pane over the real scratchpad
 * transport, with the messenger replaced by notes held in memory (the harness has no agent).
 * One with notes (plain, markdown, a long unbroken token, a live document, one still saving) and
 * one empty, whose transcript says what the scratchpad is.
 */
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { harnessRecentStore } from '../harness-recent-store.js';
import { harnessTabMemory } from '../harness-tab-memory.js';
import { useMemo } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ScratchpadPane } from '@/components/scratchpad/ScratchpadChat';
import { NoApps } from './no-apps.jsx';
import { createScratchpadTransport, scratchpadGate } from '@/lib/chat/transport/scratchpad-transport';
import { scratchpadBlobs } from '@/lib/scratchpad/scratchpad-blobs';
import { sha256Hex } from '@/lib/chat/attachments/attachment-wire';
import { readBrowserFile } from '@/lib/chat/transport/node-chat-io';
import { browserLocalSendIds } from '@/lib/chat/transport/browser-local-send-ids';

const ME = 5n;
const NOON = new Date().setHours(12, 0, 0, 0);
const note = (index, content, extra) => ({
  id: `n${index}`, content, sender_cid: ME, recipient_cid: ME, timestamp: NOON + index * 60_000, index, status: 'sent', message_type: 'text', ...extra,
});
const NOTES = [
  note(0, 'Buy oat milk'),
  note(1, 'Ideas for the **launch**: a short video, then the changelog.', { message_type: 'markdown' }),
  note(2, 'Draft link: a-very-long-unbroken-token-that-must-wrap-inside-the-bubble-and-not-push-the-layout'),
  note(3, 'Created live document: Launch plan', { message_type: 'live_document', document_id: 'doc-1', document_title: 'Launch plan' }),
  note(4, 'Call the venue back', { status: 'pending' }),
];

const serverWith = (asks) => {
  const kernel = new FakeAppsKernel({ me: 'me', visible: [], hidden: [], installs: [], permissions: new Set(), disabled: new Set() });
  kernel.asks.approvers.add('me');
  kernel.asks.asks.push(...asks);
  return { transport: kernel, openRequests: () => { window.__openedRequests = true; }, onNudge: () => () => {} };
};
/** A server with nothing waiting: the Scratchpad draws no request card. */
const NO_ASKS = serverWith([]);
/** Bob's request, with a long unbroken word in its note, waiting for this member. */
const ASKED = serverWith([{
  id: 'ask-1', app_id: 'dev.example.poll', app_name: 'Quick Poll', version: '1.0.0', scope: { NodeTree: 'n-1' }, capabilities: ['canvas'],
  note: `For the retro${'o'.repeat(120)} on Friday`, asked_by: 'bob', asked_at_ms: 1n, state: 'Open',
}]);

function harnessMessenger(notes) {
  const off = () => () => {};
  return {
    waitForReady: async () => {}, syncConnectionsFromBackend: async () => {},
    getConversationMetadata: async () => (notes.length === 0 ? null : { latestPage: 0 }),
    loadLatestMessages: async () => notes, loadMessagePage: async () => null,
    getConversation: () => ({ messages: notes }), onMessage: off, onMessageStatusChange: off,
    setActiveConversation: () => {}, markMessagesAsRead: async () => {},
    sendMessage: async () => {}, editMessage: async () => {}, deleteMessage: async () => {}, reactToMessage: async () => {}, resendMessage: async () => {},
  };
}
const nowhere = { get: async (_c, k) => { throw new Error(`Key not found: ${k}`); }, set: async () => {}, delete: async () => {} };

function Scratchpad({ notes, asks = NO_ASKS }) {
  const transport = useMemo(() => createScratchpadTransport({
    messenger: harnessMessenger(notes), self: { cid: ME, username: 'me', displayName: 'Me' },
    opening: { opener: async () => { throw new Error('the harness opens no documents'); } },
    blobs: scratchpadBlobs(ME, nowhere, sha256Hex), readFile: readBrowserFile, sendGate: scratchpadGate(ME), recent: harnessRecentStore, tabMemory: harnessTabMemory, local: browserLocalSendIds,
  }), [notes]);
  return (
    <div style={{ height: '100vh' }} className="bg-background">
      <NoApps me="me"><ConfirmDialogProvider><TooltipProvider><ScratchpadPane transport={transport} asks={asks} /></TooltipProvider></ConfirmDialogProvider></NoApps>
    </div>
  );
}

export const SCRATCHPAD_SCENARIOS = {
  scratchpad: () => <Scratchpad notes={NOTES} />,
  'scratchpad-empty': () => <Scratchpad notes={[]} />,
  'scratchpad-asked': () => <Scratchpad notes={NOTES} asks={ASKED} />,
};
