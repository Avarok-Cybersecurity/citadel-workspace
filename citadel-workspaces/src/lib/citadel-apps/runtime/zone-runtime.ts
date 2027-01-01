/**
 * The app runtime a page mounts through (design 2.3, 2.4): a zone in a page (`mount`), a tab of
 * a node's pane or a window of a desktop (`mountPane`) and a node's own page (`mountPage`) go through the same steps (mount-steps.ts), placed differently
 * (placement.ts). One runtime per page, so one plane registry and one instance cap: every instance
 * of an install here shares the registry, and zones and tabs count against the same slots.
 */
import type { AppPageMount, PaneMount, AppZoneHandle, AppZoneMount, AppZoneRuntime, GlueHandle, GlueTabMount, ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import { bindGlue } from './glue-steps';
import { InstallPlaneRegistry } from './install-plane-registry';
import { mountPlaced, type ZoneRuntimeDeps } from './mount-steps';

export function createAppZoneRuntime(deps: ZoneRuntimeDeps): AppZoneRuntime {
  const planes: InstallPlaneRegistry = new InstallPlaneRegistry();
  return {
    mount: (host: ZoneHost, zone: AppZoneMount): AppZoneHandle => mountPlaced(host, {
      install: zone.install, name: zone.manifest.name, nodeId: zone.nodeId, me: zone.me,
      placement: { kind: 'zone', zoneId: zone.zoneId, height: zone.height }, file: null, people: null, window: null,
    }, deps, planes),
    mountPane: (host: ZoneHost, tab: PaneMount): AppZoneHandle => mountPlaced(host, {
      install: tab.install, name: tab.manifest.name, nodeId: tab.nodeId, me: tab.me,
      placement: { kind: tab.placed, tabId: tab.tabId }, file: tab.file, people: tab.people, window: tab.window,
    }, deps, planes),
    mountPage: (host: ZoneHost, page: AppPageMount): AppZoneHandle => mountPlaced(host, {
      install: page.install, name: page.manifest.name, nodeId: page.nodeId, me: page.me, placement: { kind: 'page' }, file: null, people: null, window: null,
    }, deps, planes),
    bindGlue: (tab: GlueTabMount): GlueHandle => bindGlue(tab, deps, planes),
  };
}
