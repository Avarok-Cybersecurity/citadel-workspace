/**
 * An app tab's panel: the tab analogue of a placed zone (AppZone.tsx), deciding what it shows and
 * how its app is closed through the same hooks (use-placed-app.ts). A ready Citadel App ABI app is
 * mounted through the page's runtime (`mountPane`) in a host that fills the panel and tells the app
 * both of its dimensions; a first-party glue app is its registered component (first-party/
 * registry.ts). Otherwise it draws the zone's placeholder, worded for a tab. Removing a tab never
 * uninstalls anything; switching away unmounts the panel, which closes its app with `unmount`.
 */
import { useContext } from 'react';
import { glueTab, mountFor, type GlueTabLoader } from '@/lib/citadel-apps/first-party/registry';
import { AppZoneContext, type AppZoneEnvironment } from './app-zone-environment';
import { AppZoneRequired, placeholderFor, type PlaceholderView } from './AppZoneRequired';
import type { MountedFile } from '@/lib/citadel-apps/runtime/mounted-file';
import type { PanePlacement } from '@/lib/citadel-apps/runtime/placement';
import type { ZoneProps } from './zone-state';
import { usePlacedApp, type PlacedApp } from './use-placed-app';
import { AppSkeleton } from './app-loading';
import { GlueTab, RuntimeTab } from './app-tab-hosts';

/** The placeholder's height in a tab: the panel fills the pane, the placeholder sits at its top. */
const PLACEHOLDER_HEIGHT: number = 240;

interface AppTabPaneProps {
  appId: string;
  /** The tab's name among the node's tabs (`Surface::NodeTab.tab_id`), or the window's. */
  tabId: string;
  /** In a tab (or a panel beside a space), or in a window of a desktop. */
  placed: PanePlacement;
  /** The file it is opened on; null for an app opened by itself. */
  file: MountedFile | null;
  card: boolean;
}

function PlacedTab({ appId, tabId, placed, file, card, env }: AppTabPaneProps & { env: AppZoneEnvironment }): JSX.Element {
  const props: ZoneProps = { app: appId, zone: tabId, height: PLACEHOLDER_HEIGHT, floor: null };
  const { facts, view, waiting, reasonFor, actions }: PlacedApp = usePlacedApp(props, env, placed, null);
  if (view.kind === 'ready' && !waiting && env.me !== null) {
    const mounts: ReturnType<typeof mountFor> = mountFor(view.app.manifest.sdk.abi);
    if (mounts === 'worker' && env.runtime !== null) {
      return <RuntimeTab env={env} runtime={env.runtime} install={view.install} manifest={view.app.manifest} reasonFor={reasonFor} tabId={tabId} placed={placed} nodeId={env.nodeId} me={env.me} file={file} card={card} />;
    }
    const load: GlueTabLoader | null = mounts === 'glue' ? glueTab(appId) : null;
    if (load !== null && env.runtime !== null) {
      return <GlueTab env={env} runtime={env.runtime} load={load} tab={{ install: view.install, manifest: view.app.manifest, nodeId: env.nodeId, me: env.me, tabId, placed }} />;
    }
  }
  if (view.kind === 'loading') {
    return <div className="relative min-h-[320px] w-full flex-1" data-testid="app-tab-pane" data-app-id={appId}><AppSkeleton label="Loading this tab’s app…" onRetry={actions.onRetry} /></div>;
  }
  const shown: PlaceholderView = placeholderFor(view, waiting);
  return (
    <div className="mx-auto w-full max-w-3xl px-[16px] py-[8px]" data-testid="app-tab-pane" data-app-id={appId}>
      <AppZoneRequired
        placement={placed}
        appId={appId}
        floor={null}
        height={PLACEHOLDER_HEIGHT}
        view={shown}
        icon={typeof facts.listing === 'object' ? facts.listing.manifest.icon : null}
        {...actions}
      />
    </div>
  );
}

export function AppTabPane({ appId, tabId, placed, file, card }: AppTabPaneProps): JSX.Element {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  if (env === null) {
    return <p role="alert" className="m-[16px] text-sm text-destructive-emphasis">This tab can only be shown on a workspace page.</p>;
  }
  return <PlacedTab appId={appId} tabId={tabId} placed={placed} file={file} card={card} env={env} />;
}
