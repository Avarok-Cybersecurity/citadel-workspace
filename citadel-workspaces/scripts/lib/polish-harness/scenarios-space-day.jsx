/**
 * A working day in the real shell (AppLayout, the space's bar, its tabs and its chat), so a check can
 * measure the screen a person spends the day on: how much of it is the conversation, and what
 * stands round it. Input only: a tree of spaces, the roster as the server would send it, and a page
 * of the space's messages. `?tab=page|chat|calendar`, `?node=<id>|root`, `?empty=1` for a workspace just made.
 */
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { AppLayout } from '@/components/layout/AppLayout';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { NodeTabs } from '@/components/office/tabs/NodeTabs';
import { deriveTabList } from '@/lib/node-tabs/tab-list';
import { INSTALLS_UNKNOWN, shownTabs } from '@/lib/node-tabs/installed-tabs';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { updateGroups } from '@/lib/group-conversations/group-store';
import { createDefaultRoles } from '@/types/group';
import { eventEmitter } from '@/lib/event-emitter';
import { setTreeSchema } from '@/lib/entity-type-registry';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { treeNode } from './scenarios-screens.jsx';
import { workspaceState } from './workspace-state';

const NOTHING = () => {};
const CALENDAR = 'net.avarok.calendar';
const CHANNEL = 'space-day-channel';
const TAB_KEYS = { page: 'content', chat: 'chat', calendar: `app:${CALENDAR}` };
const config = (type, label, plural, icon) => ({ type_name: type, icon, label, plural_label: plural, name_placeholder: '', description_placeholder: '' });
const SCHEMA = { rules: [{ parent_type: 'Workspace', allowed_child_types: ['Space'] }, { parent_type: 'Space', allowed_child_types: ['Space'] }], entity_type_configs: [config('Workspace', 'Workspace', 'Workspaces', 'building-2'), config('Space', 'Space', 'Spaces', 'folder')] };
const NODES = Object.fromEntries([
  treeNode('eng', WORKSPACE_ROOT_ID, 'Space', 'Engineering'),
  { ...treeNode('rel', 'eng', 'Space', 'Platform reliability'), chat_enabled: true, chat_channel_id: CHANNEL },
  treeNode('train', 'eng', 'Space', 'Release train'),
  treeNode('incident', 'eng', 'Space', 'Incident review'),
  treeNode('design', WORKSPACE_ROOT_ID, 'Space', 'Design'),
  treeNode('ops', WORKSPACE_ROOT_ID, 'Space', 'Operations'),
].map((n) => [n.id, n]));
const PEOPLE = [['mara', 'Mara Lindqvist', 'owner'], ['jonas', 'Jonas Abel', 'admin'], ['priya', 'Priya Raman', 'member'], ['teo', 'Teo Vance', 'member'], ['ines', 'Ines Duarte', 'member'], ['noor', 'Noor Haddad', 'member'], ['sam', 'Sam Okoro', 'member'], ['lena', 'Lena Fischer', 'member'], ['kenji', 'Kenji Sato', 'member'], ['ade', 'Ade Okafor', 'member'], ['sofia', 'Sofia Rossi', 'member'], ['omar', 'Omar Said', 'member']]
  .map(([username, displayName, role], i) => ({ id: username, username, displayName, role, isOnline: i % 3 !== 2, banned: false, createdAt: 0, updatedAt: 0 }));
const at = (minutes) => BigInt(new Date().setHours(9, minutes, 0, 0));
const message = (id, sender, name, content, minutes, extra) => ({ id, group_id: CHANNEL, sender_id: sender, sender_name: name, message_type: 'Text', content, timestamp: at(minutes), reply_to: null, reply_count: 0, mentions: [], edited_at: null, ...extra });
const MESSAGES = [
  message('m1', 'jonas', 'Jonas Abel', 'Overnight the queue workers in the east region restarted four times. Nobody was paged because each restart cleared in under a minute, but it is the third night in a row.', 2),
  message('m2', 'priya', 'Priya Raman', 'I pulled the memory graphs. It looks like the batch importer, not the workers.', 10),
  message('m3', 'mara', 'Mara Lindqvist', 'Good catch. I will cap the importer at two concurrent jobs today and we can watch tonight.', 14),
  message('m4', 'teo', 'Teo Vance', 'Can we also add an alert for more than two restarts in an hour? Short ones should still be visible somewhere.', 21),
  message('m5', 'mara', 'Mara Lindqvist', 'Yes. I will add it to the reliability page so it is written down, and bring it to the review on Thursday.', 23),
];

const HOME = (spaces) => (
  <div className="px-6 lg:px-10 pt-8 pb-4 prose dark:prose-invert prose-sm md:prose-base lg:prose-lg max-w-4xl">
    <h1>Tidewater Labs</h1>
    <p>Direct messages, calls, files and live documents are end-to-end encrypted with post-quantum cryptography; this workspace's channels are encrypted in transit to its server, which stores them.</p>
    {spaces ? (<><h2>Spaces</h2><ul><li><strong>Engineering</strong></li><li><strong>Design</strong></li><li><strong>Operations</strong></li></ul><p>Open one from the sidebar to read its page, chat in its channel, or join a call there.</p></>)
      : (<><h2>No spaces yet</h2><p>An administrator adds the first one with the + beside the workspace in the sidebar. Until then, direct messages, groups and files all work from the sidebar.</p></>)}
  </div>
);
const DESIGN_SYNC = {
  id: 'design-sync', name: 'Design sync', ownerId: 1n, unreadCount: 2, lastMessageTime: Number(at(30)),
  members: ['mara', 'ines', 'noor', 'teo'].map((username, i) => ({ cid: BigInt(i + 1), username, roleId: i === 0 ? 'owner' : 'member', joinedAt: 0 })),
  settings: { defaultRoleId: 'member', roles: createDefaultRoles() },
};

function Day({ tab, node: asked, empty }) {
  const root = asked === 'root';
  const node = root ? WORKSPACE_ROOT_ID : asked;
  const [active, setActive] = useState(TAB_KEYS[tab]);
  useState(() => { setTreeSchema(SCHEMA); });
  useEffect(() => {
    groupMessagingManager.handleMessagesLoaded(CHANNEL, MESSAGES, false);
    // A group conversation with two unread, as the sidebar's Conversations section holds it.
    updateGroups(() => (empty ? [] : [DESIGN_SYNC]));
    const send = () => eventEmitter.emit('members:loaded', { members: empty ? PEOPLE.slice(0, 1) : PEOPLE, domainId: node, connection: { cid: 1n, request_id: 'space-day' }, accessVia: {} });
    // Again and again: a phone's drawer mounts the sidebar anew, and it asks once it is there.
    const timers = [50, 400].map((ms) => setTimeout(send, ms)); const every = setInterval(send, 600);
    return () => { timers.forEach(clearTimeout); clearInterval(every); };
  }, [node, empty]);
  const state = workspaceState({ nodes: empty ? {} : NODES, members: Object.fromEntries(PEOPLE.map((p) => [p.id, p])), currentUser: { id: 'mara', username: 'mara', name: 'Mara Lindqvist' }, workspace: { id: 'w', name: 'Tidewater Labs', metadata: new Uint8Array() }, treeSchema: SCHEMA });
  const list = deriveTabList({ chatEnabled: true, node: { kind: 'list', appIds: [CALENDAR] }, workspace: { kind: 'absent' } });
  const model = { list, tabs: shownTabs(list.tabs, INSTALLS_UNKNOWN), active, select: setActive, canConfigure: true, canSetDefault: true, busy: false, change: async () => true };
  const page = (
    <div className="px-6 lg:px-10 pt-8 pb-4 prose dark:prose-invert prose-sm md:prose-base lg:prose-lg max-w-4xl">
      <h1>Platform reliability</h1>
      <p>This space is where we keep the services running and write down what we learn when they do not. The page is the agreed version; the chat is where we work it out.</p>
      <h2>What we are watching this week</h2>
      <ul><li>Queue workers in the east region restarting overnight.</li><li>The batch importer's memory use during the nightly run.</li><li>Sign-in latency after the last release.</li></ul>
      <h2>How to raise a problem</h2>
      <p>Post it in Chat with what you saw and when. If people cannot work, start a call from this space and whoever is on rota will join.</p>
    </div>
  );
  return (
    <MemoryRouter initialEntries={[`/workspace?nodeId=${node}`]}>
      <WorkspaceProvider state={state}><PermissionsProvider><ConfirmDialogProvider><TooltipProvider>
        <AppLayout>
          <OfficeLayout title={root ? 'Tidewater Labs' : NODES[node].name} nodeId={node} roster={{ members: empty ? PEOPLE.slice(0, 1) : PEOPLE, isLoadingMembers: false, membersUnavailable: false, membersHidden: false }} isEditing={false} onEditToggle={NOTHING} canEdit>
            <NodeTabs model={model} contentView={root ? HOME(!empty) : page} chatChannelId={CHANNEL} nodeId={node} roomName={root ? 'Tidewater Labs' : NODES[node].name}
              currentUserId="mara" currentUserName="Mara Lindqvist" currentUserCid={1n} rules={null} onAdd={NOTHING} appPanel={() => <div className="p-[16px]">The calendar.</div>} />
          </OfficeLayout>
        </AppLayout>
      </TooltipProvider></ConfirmDialogProvider></PermissionsProvider></WorkspaceProvider>
    </MemoryRouter>
  );
}
const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
export const SPACE_DAY_SCENARIOS = { 'space-day': () => <Day tab={q('tab', 'chat')} node={q('node', 'rel')} empty={q('empty', '0') === '1'} /> };
