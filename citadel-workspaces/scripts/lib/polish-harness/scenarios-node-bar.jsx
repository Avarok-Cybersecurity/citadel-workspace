/**
 * A node as the app frames it: the real shell (AppLayout), top bar (OfficeLayout), tab row (NodeTabs)
 * and chat (NodeChat), so checks-node-bar.mjs measures the bar, the tabs and the composer in the
 * room they share. Nothing is stood in for but the page and the Calendar's content.
 *
 * `?tab=page|chat|calendar` chooses the tab (chat). `?room=deep` is a room three levels down with a
 * long name; otherwise a short name at the top. `?beside=1` says a document stands beside the
 * chat, which asks for the tabs in the bar: in the app only a wide chat says so, and what must hold
 * is that the bar refuses them where they would take the name's room. `?editing=1`: the page is being edited.
 *
 * `node-app-page`: a node whose page is an installed app's (AppNodePage), with its chat beside it.
 */
import { useEffect, useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { startKeyboardInsetTracking } from '@/lib/pwa/keyboard-inset';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { AppLayout } from '@/components/layout/AppLayout';
import { AppNodePage } from '@/components/workspace/AppNodePage';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { NodeTabs } from '@/components/office/tabs/NodeTabs';
import { useReportDocumentBeside } from '@/components/chat/pane/document-beside';
import { deriveTabList } from '@/lib/node-tabs/tab-list';
import { INSTALLS_UNKNOWN, shownTabs } from '@/lib/node-tabs/installed-tabs';
import { roster } from './scenarios-avatar-group.jsx';
import { DEEP, treeNode } from './scenarios-screens.jsx';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { domainNode, workspaceState } from './workspace-state';
import { pageScreen } from '@/lib/fullscreen/page-screen';

const NOTHING = () => {};
const CALENDAR = 'net.avarok.calendar';
const TAB_KEYS = { page: 'content', chat: 'chat', calendar: `app:${CALENDAR}` };
const ROOMS = {
  short: { id: 'tech', nodes: { tech: treeNode('tech', WORKSPACE_ROOT_ID, 'Space', 'Technology') } },
  deep: { id: 'standup', nodes: DEEP.nodes },
};

function Beside({ children }) {
  useReportDocumentBeside(true);
  return children;
}

/** Where the router is, for a check of something that navigates: the harness draws one page whatever the path. */
function Where() {
  const { pathname } = useLocation();
  return <output data-testid="harness-location" className="sr-only">{pathname}</output>;
}

export function InApp({ nodeId, nodes, children }) {
  // As main.tsx starts it for the app: the shell follows the visual viewport.
  useEffect(() => startKeyboardInsetTracking(), []);
  const state = workspaceState({ nodes, currentUser: { id: 'me', username: 'me', name: 'Me' }, workspace: { id: 'w', name: 'Stealth Inference Research', metadata: new Uint8Array(), acceptedDomains: [] } });
  return (
    <MemoryRouter initialEntries={[`/workspace?nodeId=${nodeId}`]}>
      <WorkspaceProvider state={state}><PermissionsProvider><ConfirmDialogProvider><TooltipProvider>
        <AppLayout>{children}</AppLayout>
        <Where />
      </TooltipProvider></ConfirmDialogProvider></PermissionsProvider></WorkspaceProvider>
    </MemoryRouter>
  );
}

/** Its install never answers here (no agent), so the page shows its waiting state; the frame around it is the app's. */
function NodeAppPage() {
  const node = { ...domainNode({ id: 'tech', name: 'Technology', parent_id: WORKSPACE_ROOT_ID, children: [], metadata: new Uint8Array() }), chat_enabled: true, chat_channel_id: 'harness-channel' };
  return <InApp nodeId={node.id} nodes={{ [node.id]: node }}><AppNodePage node={node} page={{ app: 'work.synchronized.app', installId: 'i1' }} /></InApp>;
}

function NodeBar({ room, tab, beside, editing }) {
  const [active, setActive] = useState(TAB_KEYS[tab]);
  const { id, nodes } = ROOMS[room];
  const list = deriveTabList({ chatEnabled: true, node: { kind: 'list', appIds: [CALENDAR] }, workspace: { kind: 'absent' } });
  const model = { list, tabs: shownTabs(list.tabs, INSTALLS_UNKNOWN), active, select: setActive, canConfigure: true, canSetDefault: true, busy: false, desktop: { open: false, show: () => {}, close: () => {} }, change: async () => true, hidden: [], hide: () => undefined, show: () => undefined };
  const pane = (text) => { const body = <div className="p-[16px]" data-testid="node-bar-body">{text}</div>; return beside ? <Beside>{body}</Beside> : body; };
  return (
    <InApp nodeId={id} nodes={nodes}>
      <OfficeLayout title={nodes[id].name} nodeId={id} roster={roster(12)} isEditing={editing} onEditToggle={NOTHING} canEdit>
        <NodeTabs screen={pageScreen} model={model} contentView={pane('The page.')} chatChannelId="harness-channel" nodeId={id} roomName={nodes[id].name}
          currentUserId="me" currentUserName="Me" currentUserCid={1n} rules={null} desktopPanel={<div data-testid="harness-desktop" />} appPanel={() => pane('The calendar.')} />
      </OfficeLayout>
    </InApp>
  );
}

function one(name, allowed, fallback) {
  const said = new URLSearchParams(location.search).get(name) ?? fallback;
  if (!allowed.includes(said)) throw new Error(`?${name}= must be one of ${allowed.join(', ')}; got '${said}'`);
  return said;
}

export const NODE_BAR_SCENARIOS = {
  'node-app-page': () => <NodeAppPage />,
  'node-bar': () => <NodeBar room={one('room', Object.keys(ROOMS), 'short')} tab={one('tab', Object.keys(TAB_KEYS), 'chat')} beside={one('beside', ['0', '1'], '0') === '1'} editing={one('editing', ['0', '1'], '0') === '1'} />,
};
