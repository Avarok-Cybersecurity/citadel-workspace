/**
 * Which apps a place shows beside its content, and which one its side panel holds. Pure.
 *
 * An app is in the side panel when its install reaching here keeps `side_panel` on, and has a
 * button in the top bar when it keeps `top_bar` on (surfaces.ts `surfacesOn`). The panel holds
 * the app a top-bar button opened, else the first side-panel app not closed this visit; closing
 * an app takes it out until the top bar opens it again or the place is opened anew.
 */
import type { AppInstall, AppManifest, AppSurface } from 'citadel-workspace-client-ts';
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';
import { surfacesOn } from './surfaces';

export interface PlacedApp {
  install: AppInstall;
  manifest: AppManifest;
}

/** The apps keeping `surface` on, one per app (the first install reaching here), in the order given. */
export function onSurface(apps: readonly PlacedApp[], chosen: SurfaceChoices, surface: AppSurface): PlacedApp[] {
  const seen: Set<string> = new Set();
  return apps.filter((a: PlacedApp): boolean => {
    if (seen.has(a.manifest.id) || !surfacesOn(a.manifest.surfaces, chosen.get(a.install.id) ?? null).includes(surface)) return false;
    seen.add(a.manifest.id);
    return true;
  });
}

export interface PanelState {
  /** The app a top-bar button or the panel's own switcher put there; null for the default. */
  readonly open: string | null;
  readonly collapsed: boolean;
  readonly closed: ReadonlySet<string>;
}

export type PanelEvent = { kind: 'open'; appId: string } | { kind: 'collapse' } | { kind: 'expand' } | { kind: 'close'; appId: string };

export const PANEL_START: PanelState = { open: null, collapsed: false, closed: new Set() };

export function panelReducer(state: PanelState, event: PanelEvent): PanelState {
  switch (event.kind) {
    case 'open': return { open: event.appId, collapsed: false, closed: new Set([...state.closed].filter((id: string) => id !== event.appId)) };
    case 'collapse': return { ...state, collapsed: true };
    case 'expand': return { ...state, collapsed: false };
    case 'close': return { open: null, collapsed: false, closed: new Set([...state.closed, event.appId]) };
  }
}

/** The app the panel holds: the one opened, if it is still here; else the first side-panel app not closed; null for none. */
export function panelApp(state: PanelState, panel: readonly PlacedApp[], topBar: readonly PlacedApp[]): PlacedApp | null {
  const opened: PlacedApp | undefined = state.open === null ? undefined : [...panel, ...topBar].find((a: PlacedApp) => a.manifest.id === state.open);
  if (opened !== undefined && !state.closed.has(opened.manifest.id)) return opened;
  return panel.find((a: PlacedApp) => !state.closed.has(a.manifest.id)) ?? null;
}
