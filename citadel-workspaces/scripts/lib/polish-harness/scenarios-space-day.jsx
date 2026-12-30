/**
 * A working day in the real shell (AppLayout, the space's bar, its tabs and its chat), so a check can
 * measure the screen a person spends the day on: how much of it is the conversation, and what
 * stands round it. Input only: a tree of spaces, the roster as the server would send it, and a page
 * of the space's messages. `?tab=page|chat|calendar`, `?node=<id>|root`, `?empty=1` for a workspace just made.
 * Home (`node=root`) carries what stands above the workspace's page: the catch-up strip over the real unread
 * stores with today's events handed in (the Calendar's read is the app's), or the setup list of a new workspace;
 * `?quiet=1` is a day with nothing waiting. `?edit=refused`: this person may not edit the page. `?tabs=many`: the most app tabs. `?files=1` has three recent files under Files, opened through the real
 * recent files store: the same name in a peer's storage and in your own on the server, and a long name.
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
import { PageText } from '@/components/office/PageText';
import { components } from '@/components/office/mdxComponents';
import { useCompiledMdx } from '@/components/office/use-compiled-mdx';
import { useNodeTabs } from '@/components/office/tabs/use-node-tabs';
import { rememberTab } from '@/lib/node-tabs/tab-memory';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { updateGroups } from '@/lib/group-conversations/group-store';
import { createDefaultRoles } from '@/types/group';
import { eventEmitter } from '@/lib/event-emitter';
import { setTreeSchema } from '@/lib/entity-type-registry';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { HomeTop } from '@/components/home/HomeTop';
import { SetupList } from '@/components/home/SetupList';
import { setupSteps } from '@/lib/home/setup-steps';
import { requestSetup } from '@/lib/home/setup-requests';
import { treeNode } from './scenarios-screens.jsx';
import { workspaceState } from './workspace-state';
import { instanceManager } from '@/lib/multi-instance';
import { pageRecentFiles } from '@/lib/recent-files/page-recent-files';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { pageScreen } from '@/lib/fullscreen/page-screen';

const NOTHING = () => {};
const CALENDAR = 'net.avarok.calendar';
const CHANNEL = 'space-day-channel';
const MANY_APPS = [CALENDAR, 'com.acme.kanban', 'com.acme.roadmap-planner', 'org.example.retrospectives', 'com.acme.incident-board', 'io.example.whiteboard', 'com.acme.okr-tracker', 'net.example.standup-notes'];
/** Why this person may not edit the page (`?edit=refused`); null when they may. */
const REFUSED = new URLSearchParams(location.search).get('edit') === 'refused' ? "Your role (Member) can't edit this page. Ask an admin for “Edit documents”." : null;
const TAB_KEYS = { page: 'content', chat: 'chat', calendar: `app:${CALENDAR}` };
const config = (type, label, plural, icon) => ({ type_name: type, icon, label, plural_label: plural, name_placeholder: '', description_placeholder: '' });
const SCHEMA = { id: 'default', name: 'Default Schema', max_depth: null, rules: [{ parent_type: 'Workspace', allowed_child_types: ['Space'] }, { parent_type: 'Space', allowed_child_types: ['Space'] }], entity_type_configs: [config('Workspace', 'Workspace', 'Workspaces', 'building-2'), config('Space', 'Space', 'Spaces', 'folder')] };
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

const PAGES = {
  root: `# Tidewater Labs

Tidewater Labs builds tide and current forecasting for small harbours. This workspace is where the whole company works: one space per team, and one for each thing we are shipping.

## Spaces

- **Engineering**: platform, releases and incident reviews.
- **Design**: product design and research.
- **Operations**: finance, hiring and the office.

## Who can read what

Direct messages, calls, files and live documents are end-to-end encrypted with post-quantum cryptography. This workspace's spaces are encrypted in transit to its server, which stores them.`,
  empty: `# Tidewater Labs

## No spaces yet

An administrator adds the first one with the + beside "Spaces" in the sidebar. Until then, direct messages, groups and files all work from the sidebar.`,
  space: `# Platform reliability

This space is where we keep the services running and write down what we learn when they do not. The page is the agreed version; the chat is where we work it out.

## What we are watching this week

- Queue workers in the east region restarting overnight.
- The batch importer's memory use during the nightly run.
- Sign-in latency after the last release.

## How to raise a problem

Post it in Chat with what you saw and when. If people cannot work, start a call from this space and whoever is on rota will join.`,
};
/** A stored page, compiled and drawn by the app's own pieces (BaseOffice draws it the same way). */
function StoredPage({ name, text }) {
  const { compiled } = useCompiledMdx(text, components, null, false);
  return <PageText name={name}>{compiled}</PageText>;
}
const DESIGN_SYNC = {
  id: 'design-sync', name: 'Design sync', ownerId: 1n, unreadCount: 2, lastMessageTime: Number(at(30)),
  members: ['mara', 'ines', 'noor', 'teo'].map((username, i) => ({ cid: BigInt(i + 1), username, roleId: i === 0 ? 'owner' : 'member', joinedAt: 0 })),
  settings: { defaultRoleId: 'member', roles: createDefaultRoles() },
};

const TODAY = [{ id: 'e1', title: 'Importer capacity check', startMs: at(300), time: '2:00 PM', nodeId: WORKSPACE_ROOT_ID, cancelled: false }];
/** Today's events as the Calendar would report them: handed in once, as TodayEvents does. */
function Today({ onEvents }) { useEffect(() => { onEvents(q('quiet', '0') === '1' ? [] : TODAY); return () => onEvents([]); }, [onEvents]); return null; }
const ROSTER = (empty) => ({ members: empty ? PEOPLE.slice(0, 1) : PEOPLE, isLoadingMembers: false, membersUnavailable: false, membersHidden: false, reloadMembers: NOTHING });
/** What stands above Home's page: the strip, or a new workspace's list for someone who can do every step. */
function AboveHome({ empty }) {
  // The hide choice as the app holds it, without the browser's store behind it: hidden for this page's life.
  const [hidden, setHidden] = useState(false);
  if (!empty) return <HomeTop page={{ canEdit: false, written: true, startEditing: NOTHING, roster: ROSTER(false) }} today={(props) => <Today {...props} />} setup={{ hidden, hide: () => setHidden(true) }} />;
  if (hidden) return null;
  const steps = setupSteps({ workspaceName: 'Tidewater Labs', spaces: 0, members: 1, rosterKnown: true, homeWritten: false, levelName: 'space', can: { createSpace: true, invite: true, writeHome: true } });
  return <div className="page-column flex flex-col gap-[12px] pt-[24px]" data-testid="home-top"><SetupList workspaceName="Tidewater Labs" steps={steps} onStep={(id) => { if (id === 'space' || id === 'invite') requestSetup(id); }} onHide={() => setHidden(true)} /></div>;
}

const ME_CID = 1n;
/** @type {(name: string, cid: bigint | null, peerName: string | null) => import('@/lib/recent-files/recent-files-store').OpenedFile} */
const opened = (name, cid, peerName) => ({ target: cid === null ? { kind: 'server' } : { kind: 'peer', cid }, path: `/Shared/${name}`, name, peerName, app: 'docs' });
/** Oldest first: each open goes to the top. */
const RECENT = [
  opened('Untitled (11).png', 4n, 'Dana E'),
  opened('Untitled (11).png', null, null),
  opened('Quarterly-harbour-tide-forecast-review-final-with-comments.pdf', 5n, 'Priya Raman'),
];
/** Recorded as an open records them, for this tab's session, so the sidebar reads them as it does in the app. */
async function seedRecentFiles() {
  instanceManager.setCid(ME_CID);
  for (const file of RECENT) await pageRecentFiles.noteOpened(ME_CID, file);
}

const WRITER = { writeNodeTabs: async () => {}, setDefaultAppTabs: async () => {} };
/**
 * The space's tabs over its own tab state (use-node-tabs), opened on the tab the URL names (remembered before
 * the first render), so a tab asked for from outside the pane (Home's strip) opens here as it does in the app.
 * No agent answers a permission here; the person on screen is the owner.
 */
function Tabs(props) {
  const tabs = useNodeTabs({ nodeId: props.nodeId, chatEnabled: true, nodeMetadata: { app_tabs: q('tabs', 'few') === 'many' ? MANY_APPS : [CALENDAR] }, workspaceMetadata: { default_app_tabs: [] }, here: INSTALLS_UNKNOWN, writer: WRITER, memory: null });
  return <NodeTabs screen={pageScreen} {...props} model={{ ...tabs, canConfigure: true, canSetDefault: true }} />;
}

function Day({ tab, node: asked, empty }) {
  const root = asked === 'root';
  const [editing, setEditing] = useState(false);
  const node = root ? WORKSPACE_ROOT_ID : asked;
  useState(() => { setTreeSchema(SCHEMA); rememberTab(node, TAB_KEYS[tab]); if (q('files', '0') === '1') void seedRecentFiles(); });
  useEffect(() => {
    groupMessagingManager.handleMessagesLoaded(CHANNEL, MESSAGES, false);
    // A group conversation with two unread, as the sidebar's Conversations section holds it.
    updateGroups(() => (empty || q('quiet', '0') === '1' ? [] : [DESIGN_SYNC]));
    const send = () => eventEmitter.emit('members:loaded', { members: empty ? PEOPLE.slice(0, 1) : PEOPLE, domainId: node, connection: { cid: 1n, request_id: 'space-day' }, accessVia: {} });
    // Again and again: a phone's drawer mounts the sidebar anew, and it asks once it is there.
    const timers = [50, 400].map((ms) => setTimeout(send, ms)); const every = setInterval(send, 600);
    return () => { timers.forEach(clearTimeout); clearInterval(every); };
  }, [node, empty]);
  const state = workspaceState({ nodes: empty ? {} : NODES, members: Object.fromEntries(PEOPLE.map((p) => [p.id, p])), currentUser: { id: 'mara', username: 'mara', name: 'Mara Lindqvist' }, workspace: { id: 'w', name: 'Tidewater Labs', metadata: new Uint8Array(), acceptedDomains: [] }, treeSchema: SCHEMA });
  const name = root ? 'Tidewater Labs' : NODES[node].name;
  const page = <StoredPage name={name} text={root ? (empty ? PAGES.empty : PAGES.root) : PAGES.space} />;
  return (
    <MemoryRouter initialEntries={[`/workspace?nodeId=${node}`]}>
      <WorkspaceProvider state={state}><PermissionsProvider><ConfirmDialogProvider><TooltipProvider>
        <AppLayout>
          <OfficeLayout title={name} nodeId={node} roster={{ members: empty ? PEOPLE.slice(0, 1) : PEOPLE, isLoadingMembers: false, membersUnavailable: false, membersHidden: false, reloadMembers: NOTHING }} isEditing={editing} onEditToggle={() => setEditing((now) => !now)} canEdit={REFUSED === null} editDeniedReason={REFUSED ?? undefined}>
            <Tabs contentView={root ? <><AboveHome empty={empty} />{page}</> : page} chatChannelId={CHANNEL} nodeId={node} roomName={name}
              currentUserId="mara" currentUserName="Mara Lindqvist" currentUserCid={1n} rules={null} desktopPanel={<div data-testid="harness-desktop" />} appPanel={() => <div className="p-[16px]">The calendar.</div>} />
          </OfficeLayout>
        </AppLayout>
      </TooltipProvider></ConfirmDialogProvider></PermissionsProvider></WorkspaceProvider>
    </MemoryRouter>
  );
}
const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
/** The workspace's page with the top bar's agent download chip showing, as on a browser running the in-page agent. */
function WithChip() {
  agentMode.set('worker');
  return <Day tab="chat" node="rel" empty={false} />;
}

export const SPACE_DAY_SCENARIOS = { 'space-day': () => <Day tab={q('tab', 'chat')} node={q('node', 'rel')} empty={q('empty', '0') === '1'} />, 'top-bar-with-chip': WithChip };
