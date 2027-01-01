/**
 * The two ways an app tab's app runs, wherever the tab is (a space's tab row, a chat's): a Citadel
 * App ABI app mounted through the page's runtime in a host that fills the panel and tells the app
 * both of its dimensions, and a first-party glue app as its registered component. Each runs inside
 * the app's boundary (AppBoundary), so its failure is the app's, never the workspace's.
 */
import { APP_PLACE_MIN_H } from '@/lib/citadel-apps/place-size';
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import type { CloseReason } from '@/lib/citadel-apps/sdk/generated/CloseReason';
import type { GlueTabLoader, GlueTabProps } from '@/lib/citadel-apps/first-party/registry';
import { usePermission } from '@/hooks/use-permission';
import { permits } from '@/hooks/use-permission-result';
import type { AppTabMount, AppZoneEnvironment, AppZoneHandle, AppZoneRuntime, ZoneHost } from './app-zone-environment';
import { AppBoundary } from './boundary/AppBoundary';
import { AppStopped, useAppRun, type AppRun } from './boundary/app-failure';
import { AppSkeleton } from './app-loading';
import { AppWhoSees } from './AppWhoSees';
import { useGlueBinding, type GlueBinding } from './use-glue-binding';
import { useRuntimeMount } from './use-placed-app';
import { AppPlace } from './app-conversation/AppPlace';
import { TopicJoinNotice } from './TopicJoinNotice';

interface TabRuntimeHostProps {
  runtime: AppZoneRuntime;
  install: AppInstall;
  manifest: AppManifest;
  reasonFor: (running: AppInstall) => CloseReason;
  tabId: string;
  placed: AppTabMount['placed'];
  nodeId: string;
  me: string;
}

function TabRuntimeHost({ runtime, install, manifest, reasonFor, tabId, placed, nodeId, me }: TabRuntimeHostProps): JSX.Element {
  const mount: (slots: ZoneHost) => AppZoneHandle = useCallback((slots: ZoneHost): AppZoneHandle =>
    runtime.mountPane(slots, { install, manifest, tabId, placed, nodeId, me }),
  [runtime, install, manifest, tabId, placed, nodeId, me]);
  const { host, toolbar, conversation, identity, shows } = useRuntimeMount(install, mount, reasonFor);
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col" data-testid="app-tab-pane" data-app-id={manifest.id}>
      <AppWhoSees install={install} manifest={manifest} />
      <div ref={toolbar} data-testid="app-tab-toolbar-slot" className="flex-shrink-0 px-[8px]" />
      <div className="flex-shrink-0 px-[8px]"><TopicJoinNotice installId={install.id} appName={manifest.name} /></div>
      <AppPlace host={host} testId="app-tab-host" conversation={conversation} identity={identity} shows={shows} appName={manifest.name} className="min-h-[320px] w-full flex-1" />
    </div>
  );
}

function GlueTabHost({ runtime, load, tab }: { runtime: AppZoneRuntime; load: GlueTabLoader; tab: AppTabMount }): JSX.Element {
  const binding: GlueBinding = useGlueBinding(runtime, tab);
  const { report, restart }: AppRun = useAppRun();
  const props: Omit<GlueTabProps, 'glue' | 'mayEditNode'> = tab;
  const edit: ReturnType<typeof usePermission> = usePermission(tab.nodeId, 'EditMdx');
  const [loaded, setLoaded] = useState<{ Tab: ComponentType<GlueTabProps> } | 'loading'>('loading');
  useEffect(() => {
    let live: boolean = true;
    load().then((Tab: ComponentType<GlueTabProps>): void => { if (live) setLoaded({ Tab }); }, (error: unknown): void => {
      console.error(`[apps] ${props.manifest.name}'s tab did not load`, error);
      if (live) report(new AppStopped('Its part of the workspace did not load.', false));
    });
    return (): void => { live = false; };
  }, [load, props.manifest.name, report]);
  if (binding.kind === 'stopped') return <p role="alert" className="m-[16px] text-sm text-destructive-emphasis">{binding.why}</p>;
  if (loaded === 'loading' || binding.kind === 'binding') {
    return <div className="relative w-full flex-1" style={{ minHeight: `${APP_PLACE_MIN_H}px` }}><AppSkeleton label={`Loading ${props.manifest.name}…`} onRetry={restart} /></div>;
  }
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col" data-testid="app-tab-pane" data-app-id={props.manifest.id}>
      <AppWhoSees install={tab.install} manifest={props.manifest} />
      <div className="flex-shrink-0 px-[8px]"><TopicJoinNotice installId={tab.install.id} appName={props.manifest.name} /></div>
      <loaded.Tab {...props} glue={binding.instance} mayEditNode={permits(edit)} />
    </div>
  );
}

type BoundaryEnv = Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'>;

/** A Citadel App ABI app's tab, inside its boundary. */
export function RuntimeTab(props: TabRuntimeHostProps & { env: BoundaryEnv }): JSX.Element {
  const { env, ...host } = props;
  return <AppBoundary env={env} install={host.install} name={host.manifest.name} surface="visible"><TabRuntimeHost {...host} /></AppBoundary>;
}

/** A first-party glue app's tab, inside its boundary. */
export function GlueTab({ env, runtime, load, tab }: { env: BoundaryEnv; runtime: AppZoneRuntime; load: GlueTabLoader; tab: AppTabMount }): JSX.Element {
  return <AppBoundary env={env} install={tab.install} name={tab.manifest.name} surface="visible"><GlueTabHost runtime={runtime} load={load} tab={tab} /></AppBoundary>;
}
