/**
 * A room's chat with a live Citadel Doc open in it, for check-doc-dock-geometry.mjs: the real pane
 * over the real node transport (the polish harness's node-chat channel and messages), whose
 * documents open as a blank replica on the real cdoc worker and wasm, as the docs harness opens
 * one. Around it, the room as the app frames it: a stand-in for the top bar (3.5rem), the office
 * header (OfficeLayout) and the node's tabs (NodeTabs), the chat in an app tab's panel since a
 * chat tab's panel would build the workspace server's transport. Beside it, from 768px up, a
 * stand-in for the app's sidebar at its shipped width (16rem), so the chat gets the width it gets
 * in the app. The check opens the document from its message, as a person does. `?theme=dark` and
 * `?motion=lite` set what the app's settings set. `?room=engine` and `?room=deep` end the tab row in
 * the app's call buttons, for what they leave the name; `deep` is a room three levels down with a
 * long name and a dozen members.
 *
 * Without `room` the call buttons are left out: the 44px rule for the document's chrome is checked with
 * a mouse, where they are 35px by decision. name-beside-tabs.mjs measures them on both pointers.
 *
 * A second document is shared earlier in the channel, and the account's Recent list is kept in
 * sessionStorage (harness-recent-store.js), so a reload signs out and back in on the same agent.
 */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { NodeTabs } from '@/components/office/tabs/NodeTabs';
import { pageScreen } from '@/lib/fullscreen/page-screen';
import { deriveTabList } from '@/lib/node-tabs/tab-list';
import { INSTALLS_UNKNOWN, shownTabs } from '@/lib/node-tabs/installed-tabs';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import '@/index.css';
import '@/styles/brand-tokens.css';
import '@/styles/touch-controls.css';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { NodeChatHeader, NodeChatTitleNote } from '@/components/chat/pane/NodeChatHeader';
import { createNodeTransport } from '@/lib/chat/transport/node-transport';
import { createValueStore } from '@/lib/value-store';
import { browserClock } from '@/lib/browser-clock';
import { keepBlankReplica } from '@/components/documents/blank-replica';
import { memoryPicturePlan, memoryPictures } from '@/lib/cdoc/pictures/__tests__/doubles/memory-pictures';
import { defaultAppearanceSettings } from '@/lib/appearance-settings';
import { NODE_CHAT_IO } from '../polish-harness/scenarios-node-chat.jsx';
import { harnessRecentStore } from '../harness-recent-store.js';
import { harnessTabMemory } from '../harness-tab-memory.js';
import { paintHarnessLook } from '../harness-look';
import { SECOND_DOCUMENT } from './recent-fixture.js';
import { LONG_TOKEN_MESSAGES } from './long-tokens.js';
import { groupMessagingManager } from '@/lib/group-messaging-manager';

// The app's root size, as its Appearance settings apply it by default (14px): every rem here is the app's.
document.documentElement.style.fontSize = `${defaultAppearanceSettings.fontSize}px`;
const params = new URLSearchParams(location.search);
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark');
// The look, as the app paints it: the default unless the URL or the run asks (lib/harness-look.ts).
paintHarnessLook(params);
// The app's Lite motion tier, as applyMotionPreference sets it (lib/motion-state.ts).
if (params.get('motion') === 'lite') document.documentElement.classList.add('lite-motion');

/** The app's sidebar is a sheet below 768px (use-mobile.tsx), so the chat is the whole width there. */
const WITH_SIDEBAR = window.innerWidth >= 768;
const ROSTER = [{ username: 'me', displayName: 'Me' }, { username: 'ada', displayName: 'Ada Lovelace' }];
const ROOM_ASKED = params.get('room');
if (![null, 'engine', 'deep'].includes(ROOM_ASKED)) throw new Error(`?room= must be engine or deep; got '${ROOM_ASKED}'`);
const DEEP = ROOM_ASKED === 'deep';
/** `?editing=1`: the room's page is being edited, so the bar holds Cancel and Save. */
const EDITING = params.get('editing') === '1';
const ROOM = { id: 'harness-node', name: DEEP ? 'Platform Reliability and Infrastructure Engineering Working Group' : 'Technology' };
/** The levels above the room, top first, as a workspace with several names them. */
const ABOVE = DEEP ? ['Analytical research', 'Engines and mechanisms', 'Difference engine'] : [];
const CHAT_APP = 'harness.chat';
const STATE = {
  members: {}, currentUser: { id: 'me', username: 'me', name: 'Me' }, treeSchema: null, loading: { workspace: false, members: false, nodes: false },
  workspace: { id: 'w', name: 'Analytical Engines' },
  nodes: Object.fromEntries([...ABOVE.map((name, i) => ({ id: `above-${i}`, name })), ROOM].map((node, depth, path) => [node.id, {
    id: node.id, parent_id: path[depth - 1]?.id ?? WORKSPACE_ROOT_ID, entity_type: { Child: 'Room' }, depth, name: node.name, description: '', owner_id: '', members: [], children: [],
    mdx_content: '', mdx_content_hash: null, rules: null, chat_enabled: true, chat_channel_id: 'harness-channel', default_permissions: {},
    metadata: [], allowed_child_types: [], is_default: false, created_at: 0n, updated_at: 0n,
  }])),
};
/** The room's members as useDomainMembers hands them to the header. */
const MEMBERS = {
  members: Array.from({ length: DEEP ? 12 : 2 }, (_, i) => ({ id: `m${i}`, username: `m${i}`, displayName: `Member ${i + 1}`, isOnline: true, banned: false, createdAt: 0, updatedAt: 0 })),
  isLoadingMembers: false, membersUnavailable: false, membersHidden: false,
};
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
    groupMessagingManager.handleMessagesLoaded('harness-channel', [...LONG_TOKEN_MESSAGES, {
      id: 'g0', group_id: 'harness-channel', sender_id: 'ada', sender_name: 'Ada Lovelace', content: SECOND_DOCUMENT.title,
      message_type: { LiveDocument: { document_id: SECOND_DOCUMENT.id } }, timestamp: BigInt(new Date().setHours(9, 0, 0, 0)),
      reply_to: null, reply_count: 0, mentions: [], edited_at: null,
    }], false, true);
  },
};

/** The room's tabs: its page, the Calendar, and the chat (an app tab here; see above). */
function useRoomTabs() {
  const [active, setActive] = useState(`app:${CHAT_APP}`);
  const list = deriveTabList({ chatEnabled: false, node: { kind: 'list', appIds: ['net.avarok.calendar', CHAT_APP] }, workspace: { kind: 'absent' } });
  return { list, tabs: shownTabs(list.tabs, INSTALLS_UNKNOWN), hidden: [], hide: () => undefined, show: () => undefined, desktop: { open: false, show: () => undefined, close: () => undefined }, active, select: setActive, canConfigure: true, canSetDefault: true, busy: false, change: async () => true };
}

function DocDock() {
  const tabs = useRoomTabs();
  const transport = useMemo(() => createNodeTransport({
    channelId: 'harness-channel', nodeId: 'harness-node', channelName: 'Engine room', self: { cid: 1n, username: 'me', displayName: 'Me' },
    sendGate: createValueStore('doc-dock-gate', 'allowed'), io: IO, recent: harnessRecentStore, tabMemory: harnessTabMemory, mintLocalId: () => `local-${Date.now()}`, now: Date.now,
    roster: createValueStore('doc-dock-roster', ROSTER), clock: browserClock, opening: OPENING,
  }), []);
  return (
    <div className="flex h-screen min-h-0 bg-background">
      {/* Inline styles: Tailwind scans src/, not this page, so a class only used here is never generated. */}
      {WITH_SIDEBAR && <div aria-hidden="true" style={{ width: '16rem', flexShrink: 0 }} className="border-r border-border bg-muted" data-testid="sidebar-stand-in" />}
      {/* The room fills what the top bar leaves. At the window's whole height below the bar, the page itself scrolled, and WebKit's scrollbar took 8px of the width the dock is decided by. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div aria-hidden="true" style={{ height: '3.5rem', flexShrink: 0 }} className="border-b border-border bg-muted" data-testid="top-bar-stand-in" />
        <div className="min-h-0 flex-1"><MemoryRouter><WorkspaceProvider state={STATE}><PermissionsProvider><ConfirmDialogProvider><TooltipProvider>
          <OfficeLayout title={ROOM.name} nodeId={ROOM.id} roster={MEMBERS} isEditing={EDITING} onEditToggle={() => {}} canEdit>
            <NodeTabs screen={pageScreen} desktopPanel={<p>The desktop.</p>} model={tabs} contentView={<p>The room's page.</p>} chatChannelId={ROOM_ASKED === null ? null : 'harness-channel'} nodeId={ROOM.id} roomName={ROOM.name} currentUserId="me" currentUserName="Me"
              currentUserCid={1n} rules={null} appPanel={() => (
                <ChatPane apps={null} transport={transport} pause={null} header={(status) => <NodeChatHeader roster={ROSTER} typing={[]} rules={null} documentShown={status.documentShown} />}
                  titleBarNote={() => <NodeChatTitleNote roster={ROSTER} typing={[]} />} />
              )} />
          </OfficeLayout>
        </TooltipProvider></ConfirmDialogProvider></PermissionsProvider></WorkspaceProvider></MemoryRouter></div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<DocDock />);
