/**
 * The body of a node's page: its tabs, with "+" at their end for everyone who can see the space,
 * which opens that person's own Desktop tab (components/desktop). The page's app zones, its app tabs and
 * the tab row share one zone environment (AppZonePage), so they read the node's installs once,
 * and an app tab is shown only while an install of its app reaches this person here.
 */
import { useContext, useMemo, type ReactNode } from 'react';
import { deviceTabMemory } from '@/lib/chat/tab-memory/tab-memory-device';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import WorkspaceService from '@/lib/workspace-service';
import type { AppStoreRequest } from '@/lib/citadel-apps/app-store-request';
import { appIdsOf, ownTabsSource } from '@/lib/node-tabs/tab-list';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { AppZonePage } from '../app-zone/AppZonePage';
import { AppZoneContext } from '../app-zone/app-zone-environment';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { useInstallsHere } from './use-installs-here';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { covers } from '@/lib/citadel-apps/install-covers';
import type { PlacedApp } from '@/lib/citadel-apps/place-surfaces';
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';
import { usePlaceSurfaces, type PlaceSurfaces } from '@/components/citadel-apps/surfaces/use-place-surfaces';
import { PlaceWithPanel } from '@/components/citadel-apps/surfaces/PlaceWithPanel';
import { TopBarApps } from '@/components/citadel-apps/surfaces/TopBarApps';
import { pageZoneRuntime } from '../app-zone/lazy-runtime';
import { AppTabPane } from '../app-zone/AppTabPane';
import type { ChatSurface } from '../chat-surface';
import { Desktop } from '@/components/desktop/Desktop';
import { PAGE_DESK_PORTS } from '@/components/desktop/desk-ports-page';
import { pageScreen } from '@/lib/fullscreen/page-screen';
import { NodeTabs } from './NodeTabs';
import { useNodeTabs, type NodeTabsModel, type NodeTabsWriter } from './use-node-tabs';

const WRITER: NodeTabsWriter = {
  writeNodeTabs: (nodeId: string, appIds: readonly string[] | null): Promise<void> => WorkspaceService.writeNodeTabs(nodeId, appIds),
  setDefaultAppTabs: (appIds: readonly string[]): Promise<void> => WorkspaceService.setDefaultAppTabs(appIds),
};

interface NodePaneProps {
  nodeId: string;
  node: DomainNode | null;
  chat: ChatSurface | null;
  contentView: ReactNode;
  roomName: string;
  reader: { id: string; displayName: string };
  /** The reader's CID; undefined until the tab knows it. */
  readerCid: bigint | undefined;
}

/** What "+" opens: the apps that can be a tab here, each added through this pane's own write. */
export function addTabRequest(nodeId: string, model: NodeTabsModel): AppStoreRequest {
  return { kind: 'tab', target: { nodeId, tabs: appIdsOf(model.list), add: (appId: string): Promise<boolean> => model.change({ kind: 'add', appId }) } };
}

export function NodePane(props: NodePaneProps): JSX.Element {
  return (
    <AppZonePage nodeId={props.nodeId} runtime={pageZoneRuntime}>
      <NodePaneBody {...props} />
    </AppZonePage>
  );
}

/** Inside the page's zone environment: its installs decide which app tabs are shown. */
function NodePaneBody({ nodeId, node, chat, contentView, roomName, reader, readerCid }: NodePaneProps): JSX.Element {
  const { state } = useWorkspace();
  const channelId: string | null = chat?.enabled === true ? chat.channelId : null;
  const here: InstallsHere = useInstallsHere(useContext(AppZoneContext));
  const memory: TabMemoryPort | null = useMemo((): TabMemoryPort | null => (readerCid === undefined || readerCid <= 0n ? null : deviceTabMemory.forPane(readerCid, nodeId)), [readerCid, nodeId]);
  const model: NodeTabsModel = useNodeTabs({
    nodeId,
    chatEnabled: channelId !== null,
    nodeMetadata: ownTabsSource(nodeId, node?.metadata, state.workspace?.metadata),
    workspaceMetadata: state.workspace?.metadata,
    here,
    writer: WRITER,
    memory,
  });
  const reaching: readonly AppInstall[] = here.kind === 'known' ? here.installs.filter((i: AppInstall): boolean => covers(i.scope, here.me, here.nodeId, here.ancestors)) : NO_INSTALLS;
  const surfaces: PlaceSurfaces = usePlaceSurfaces(reaching, here.kind === 'known' ? here.chosen : NO_CHOICES);
  const body: ReactNode = (
    <NodeTabs
      model={model}
      contentView={contentView}
      chatChannelId={channelId}
      nodeId={nodeId}
      roomName={roomName}
      currentUserId={reader.id}
      currentUserName={reader.displayName}
      currentUserCid={readerCid}
      rules={node?.rules ? node.rules : null}
      appPanel={(appId: string): ReactNode => <AppTabPane appId={appId} tabId={appId} placed="tab" file={null} card={false} />}
      desktopPanel={<Desktop nodeId={nodeId} account={readerCid} here={here} reaching={reaching} model={model} ports={PAGE_DESK_PORTS} />}
      screen={pageScreen}
    />
  );
  return (
    <>
      <TopBarApps surfaces={surfaces} />
      <PlaceWithPanel surfaces={surfaces} renderApp={(app: PlacedApp): ReactNode => <AppTabPane appId={app.manifest.id} tabId={`panel:${app.manifest.id}`} placed="tab" file={null} card={false} />}>{body}</PlaceWithPanel>
    </>
  );
}

const NO_INSTALLS: readonly AppInstall[] = [];
const NO_CHOICES: SurfaceChoices = new Map();
