/**
 * A space with apps beside it, in the real shell and top bar (scenarios-node-bar.jsx): Sticky
 * Notes in the side panel, and Timer with a button in the top bar (a "More actions" row on a
 * phone). The apps come from the contract fake of the kernel, through the page's zone data.
 */
import { useMemo } from 'react';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { NodeTabs } from '@/components/office/tabs/NodeTabs';
import { AppZoneContext } from '@/components/office/app-zone/app-zone-environment';
import { usePlaceSurfaces } from '@/components/citadel-apps/surfaces/use-place-surfaces';
import { PlaceWithPanel } from '@/components/citadel-apps/surfaces/PlaceWithPanel';
import { TopBarApps } from '@/components/citadel-apps/surfaces/TopBarApps';
import { deriveTabList } from '@/lib/node-tabs/tab-list';
import { INSTALLS_UNKNOWN, shownTabs } from '@/lib/node-tabs/installed-tabs';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { rootZoneEnv } from '@/test/root-zone-env';
import { installOf } from '@/test/app-install-fixture';
import { roster } from './scenarios-avatar-group.jsx';
import { treeNode } from './scenarios-screens.jsx';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { NOTES_LISTING, TIMER_LISTING } from './scenarios-app-store.jsx';
import { InApp } from './scenarios-node-bar.jsx';
import { pageScreen } from '@/lib/fullscreen/page-screen';

const NODES = { tech: treeNode('tech', WORKSPACE_ROOT_ID, 'Space', 'Technology') };
const INSTALLS = [installOf('dev.example.notes', 'Workspace', { id: 'notes' }), installOf('dev.example.timer', 'Workspace', { id: 'timer' })];
const KERNEL = new FakeAppsKernel({ me: 'me', visible: [NOTES_LISTING, TIMER_LISTING], hidden: [], installs: INSTALLS, permissions: new Set(), disabled: new Set() });
const NO_CHOICES = new Map();
const NOTHING = () => {};

function Beside() {
  const surfaces = usePlaceSurfaces(INSTALLS, NO_CHOICES);
  const list = deriveTabList({ chatEnabled: true, node: { kind: 'absent' }, workspace: { kind: 'absent' } });
  const model = { list, tabs: shownTabs(list.tabs, INSTALLS_UNKNOWN), active: /** @type {const} */ ('content'), select: NOTHING, canConfigure: false, canSetDefault: false, busy: false, desktop: { open: false, show: () => {}, close: () => {} }, change: async () => true, hidden: [], hide: () => undefined, show: () => undefined };
  const body = <div className="p-[16px]" data-testid="node-bar-body">The page.</div>;
  return (
    <>
      <TopBarApps surfaces={surfaces} />
      <PlaceWithPanel surfaces={surfaces} renderApp={(app) => <p className="p-[12px] text-sm" data-testid="panel-app">{app.manifest.name}</p>}>
        <NodeTabs screen={pageScreen} model={model} contentView={body} chatChannelId="harness-channel" nodeId="tech" roomName="Technology"
          currentUserId="me" currentUserName="Me" currentUserCid={1n} rules={null} desktopPanel={<div data-testid="harness-desktop" />} appPanel={() => body} />
      </PlaceWithPanel>
    </>
  );
}

function NodeBarApps() {
  const env = useMemo(() => rootZoneEnv(KERNEL, 'me'), []);
  return (
    <InApp nodeId="tech" nodes={NODES}>
      <OfficeLayout title="Technology" nodeId="tech" roster={roster(3)} isEditing={false} onEditToggle={NOTHING} canEdit>
        <AppZoneContext.Provider value={env}><Beside /></AppZoneContext.Provider>
      </OfficeLayout>
    </InApp>
  );
}

export const NODE_BAR_APPS_SCENARIOS = { 'node-bar-apps': () => <NodeBarApps /> };
