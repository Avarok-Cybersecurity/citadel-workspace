/**
 * The main screens, assembled from the real components with typed-in input. For the UX Oracle's captures
 * and for the geometry walker; nothing here replaces a component.
 */
import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarProvider } from '@/components/ui/sidebar';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { Toaster } from '@/components/ui/sonner';
import { GroupChatHeader } from '@/components/chat/GroupChatHeader';
import { SettingsModal } from '@/components/SettingsModal';
import { DevModeOnly } from '@/components/DevModeOnly';
import { LeaderIndicator } from '@/components/ui/leader-indicator';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { OfficeHeaderSlotContext } from '@/components/office/office-header-slot';
import { TabRow } from '@/components/office/tabs/TabRow';
import { Tabs } from '@/components/ui/tabs';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import Landing from '@/pages/Landing';
import { ADA } from './scenarios-people.jsx';

const NOTHING = () => {};
const STATE = {
  members: { ada: ADA, grace: { id: 'grace', username: 'grace', displayName: 'Grace Hopper', role: 'admin', isOnline: true } },
  currentUser: { id: 'me', username: 'me', name: 'Me' },
  nodes: {}, treeSchema: null, loading: { workspace: false, members: false, nodes: false },
};

export function Shell({ children, route = '/', state = STATE }) {
  return (
    <MemoryRouter initialEntries={[route]}>
      <WorkspaceProvider state={state}>
        <PermissionsProvider>
          <ConfirmDialogProvider>
            <TooltipProvider>
              <SidebarProvider>
                <Toaster />
                {children}
              </SidebarProvider>
            </TooltipProvider>
          </ConfirmDialogProvider>
        </PermissionsProvider>
      </WorkspaceProvider>
    </MemoryRouter>
  );
}

const treeNode = (id, parent, type, name) => ({
  id, parent_id: parent, entity_type: { Child: type }, depth: 0, name, description: '', owner_id: '', members: [], children: [],
  mdx_content: '', mdx_content_hash: null, rules: null, chat_enabled: false, chat_channel_id: null, default_permissions: {},
  metadata: [], allowed_child_types: [], is_default: false, created_at: 0n, updated_at: 0n,
});
/** Four levels deep, with names as long as people give them, so the header has to fold and truncate. */
const DEEP = {
  ...STATE,
  workspace: { id: 'w', name: 'LexelNet Research and Development' },
  nodes: Object.fromEntries([
    treeNode('hq', WORKSPACE_ROOT_ID, 'Office', 'Headquarters and Engineering Operations'),
    treeNode('floor', 'hq', 'Floor', 'Third floor, east wing'),
    treeNode('standup', 'floor', 'Room', 'Daily standup and planning for the platform team'),
  ].map((n) => [n.id, n])),
};

function OfficeHeader() {
  return (
    <Shell route="/workspace?nodeId=standup" state={DEEP}>
      <OfficeLayout title={DEEP.nodes.standup.name} nodeId="standup" isEditing={false} onEditToggle={NOTHING} canEdit>
        <p style={{ padding: 16 }}>The page under the header.</p>
      </OfficeLayout>
    </Shell>
  );
}

/** @type {readonly import('@/lib/node-tabs/tab-list').NodeTab[]} */
const MOVED_TABS = [{ key: 'content', kind: 'content' }, { key: 'chat', kind: 'chat' }, { key: 'app:calendar', kind: 'app', appId: 'calendar' }];
/** The node's tab row moved up into the header, as NodeTabs moves it while a chat shows a document beside it. */
function MovedTabs() {
  const slot = useContext(OfficeHeaderSlotContext);
  return slot === null ? null : createPortal(<Tabs value="content"><TabRow tabs={MOVED_TABS} names={new Map()} menu={null} onAdd={NOTHING} trailing={null} inHeader /></Tabs>, slot);
}

/** The header holding the moved tabs, in a pane `?bar=` px wide: what the app leaves it beside the sidebar and a side panel. */
function OfficeHeaderTabs() {
  const bar = Number(new URLSearchParams(window.location.search).get('bar') ?? window.innerWidth);
  return (
    <Shell route="/workspace?nodeId=standup" state={DEEP}>
      <div style={{ width: bar }} data-testid="office-header-pane">
        <OfficeLayout title={DEEP.nodes.standup.name} nodeId="standup" isEditing={false} onEditToggle={NOTHING} canEdit>
          <MovedTabs />
        </OfficeLayout>
      </div>
    </Shell>
  );
}

const settingsTab = (tab) => () => <Shell><SettingsModal open onOpenChange={NOTHING} tab={tab} /></Shell>;
/** Advanced, beside the top bar's Dev mode gate as TopBar mounts it, so a check sees the badge come and go. */
const AdvancedSettings = () => (
  <Shell>
    <div data-testid="dev-mode-internals" className="fixed left-2 top-2"><DevModeOnly><LeaderIndicator /></DevModeOnly></div>
    <SettingsModal open onOpenChange={NOTHING} tab="advanced" />
  </Shell>
);
const SignIn = () => <Shell><Landing /></Shell>;

export const SCREEN_SCENARIOS = { settings: settingsTab('general'), 'settings-connections': settingsTab('connections'), 'settings-appearance': settingsTab('appearance'), 'settings-privacy': settingsTab('privacy'), 'settings-notifications': settingsTab('notifications'), 'settings-advanced': AdvancedSettings, landing: SignIn, 'office-header': OfficeHeader, 'office-header-tabs': OfficeHeaderTabs };
