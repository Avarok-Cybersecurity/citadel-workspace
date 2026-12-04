/**
 * A chat with a live Citadel Doc open in it, for check-doc-dock-geometry.mjs: the real pane over
 * the real node transport (the polish harness's node-chat channel and messages), whose documents
 * open as a blank replica on the real cdoc worker and wasm, as the docs harness opens one. Beside
 * it, from 768px up, a stand-in for the app's sidebar at its shipped width (16rem), so the chat
 * gets the width it gets in the app. The check opens the document from its message, as a person
 * does. `?theme=dark` and `?motion=lite` set what the app's settings set.
 *
 * A second document is shared earlier in the channel, and the account's Recent list is kept in
 * sessionStorage (harness-recent-store.js), so a reload signs out and back in on the same agent.
 */
import { useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/brand-tokens.css';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { NodeChatHeader } from '@/components/chat/pane/NodeChatHeader';
import { createNodeTransport } from '@/lib/chat/transport/node-transport';
import { createValueStore } from '@/lib/value-store';
import { browserClock } from '@/lib/browser-clock';
import { keepBlankReplica } from '@/components/documents/blank-replica';
import { memoryPicturePlan, memoryPictures } from '@/lib/cdoc/pictures/__tests__/doubles/memory-pictures';
import { defaultAppearanceSettings } from '@/lib/appearance-settings';
import { NODE_CHAT_IO } from '../polish-harness/scenarios-node-chat.jsx';
import { harnessRecentStore } from '../harness-recent-store.js';
import { SECOND_DOCUMENT } from './recent-fixture.js';
import { groupMessagingManager } from '@/lib/group-messaging-manager';

// The app's root size, as its Appearance settings apply it by default (14px): every rem here is the app's.
document.documentElement.style.fontSize = `${defaultAppearanceSettings.fontSize}px`;
const params = new URLSearchParams(location.search);
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark');
// The app's Lite motion tier, as applyMotionPreference sets it (lib/motion-state.ts).
if (params.get('motion') === 'lite') document.documentElement.classList.add('lite-motion');

/** The app's sidebar is a sheet below 768px (use-mobile.tsx), so the chat is the whole width there. */
const WITH_SIDEBAR = window.innerWidth >= 768;
const ROSTER = [{ username: 'me', displayName: 'Me', online: true }, { username: 'ada', displayName: 'Ada Lovelace', online: true }];
const PICTURES = memoryPicturePlan(memoryPictures(), { kind: 'page', nodeId: 'doc-dock-harness' });

/** Every document opens as a blank replica kept in this page, renamable (as a direct chat's is). */
const OPENING = {
  opener: async () => (request) => {
    const title = createValueStore(`doc-dock-title:${request.docId}`, request.title);
    return {
      editing: { kind: 'replica', keep: keepBlankReplica, save: null, pictures: PICTURES },
      title,
      rename: async (next) => { title.set(next); },
    };
  },
};

/** The channel's messages, with a second document shared before the first (prepended: it is older). */
const IO = {
  ...NODE_CHAT_IO,
  latest: async () => {
    await NODE_CHAT_IO.latest();
    groupMessagingManager.handleMessagesLoaded('harness-channel', [{
      id: 'g0', group_id: 'harness-channel', sender_id: 'ada', sender_name: 'Ada Lovelace', content: SECOND_DOCUMENT.title,
      message_type: { LiveDocument: { document_id: SECOND_DOCUMENT.id } }, timestamp: BigInt(new Date().setHours(9, 0, 0, 0)),
      reply_to: null, reply_count: 0, mentions: [], edited_at: null,
    }], false, true);
  },
};

function DocDock() {
  const transport = useMemo(() => createNodeTransport({
    channelId: 'harness-channel', nodeId: 'harness-node', channelName: 'Engine room', self: { cid: 1n, username: 'me', displayName: 'Me' },
    sendGate: createValueStore('doc-dock-gate', 'allowed'), io: IO, recent: harnessRecentStore, mintLocalId: () => `local-${Date.now()}`, now: Date.now,
    roster: createValueStore('doc-dock-roster', ROSTER), clock: browserClock, opening: OPENING,
  }), []);
  return (
    <div className="flex h-screen min-h-0 bg-background">
      {/* Inline styles: Tailwind scans src/, not this page, so a class only used here is never generated. */}
      {WITH_SIDEBAR && <div aria-hidden="true" style={{ width: '16rem', flexShrink: 0 }} className="border-r border-border bg-muted" data-testid="sidebar-stand-in" />}
      <div className="min-h-0 min-w-0 flex-1">
        <ConfirmDialogProvider><TooltipProvider>
          <ChatPane transport={transport} pause={null} header={() => <NodeChatHeader roster={ROSTER} typing={[]} rules={null} />} />
        </TooltipProvider></ConfirmDialogProvider>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<DocDock />);
