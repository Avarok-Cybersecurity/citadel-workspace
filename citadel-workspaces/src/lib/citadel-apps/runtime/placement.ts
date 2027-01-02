/**
 * Where an instance runs: a zone in a page (`md_zone`, of the author's height, resized in width
 * only), a tab of a node's pane (`node_tab`, filling the panel, resized in both dimensions), the
 * node's page itself (`node_page`, node-page-abi.md §3: filling the pane, resized in both), or a
 * window of a member's desktop (`desktop_window`, or the app's tab for one made before windows). The
 * app is told which through `AppContext.surface`, and runs only where its manifest says it can. The
 * app ABI has no word for a window yet, so an app in one is told it is in a tab, which it fills alike.
 */
import type { AppManifest, AppSurface } from 'citadel-workspace-client-ts';
import type { Surface } from '../sdk/generated/Surface';

export type Placement =
  | { readonly kind: 'zone'; readonly zoneId: string; readonly height: number }
  | { readonly kind: 'tab'; readonly tabId: string }
  | { readonly kind: 'page' }
  | { readonly kind: 'window'; readonly tabId: string };

/** The placements that fill a panel an app shares with others, each under a tab id. */
export type PanePlacement = 'tab' | 'window';

export interface PlacedSize {
  /** CSS pixels, each at least 1. */
  readonly width: number;
  readonly height: number;
}

/** The surfaces a placement of each kind mounts. */
const SURFACES_OF: Readonly<Record<Placement['kind'], readonly AppSurface[]>> = { zone: ['md_zone'], tab: ['node_tab'], page: ['node_page'], window: ['desktop_window', 'node_tab'] };

export function surfacesOf(kind: Placement['kind']): readonly AppSurface[] {
  return SURFACES_OF[kind];
}

/** Whether `manifest` lists a surface a placement of `kind` mounts. */
export function runsOn(manifest: Pick<AppManifest, 'surfaces'>, kind: Placement['kind']): boolean {
  return surfacesOf(kind).some((s: AppSurface): boolean => manifest.surfaces.includes(s));
}

export function surfaceOf(p: Placement): Surface {
  if (p.kind === 'zone') return { md_zone: { zone_id: p.zoneId } };
  return p.kind === 'page' ? { node_page: {} } : { node_tab: { tab_id: p.tabId } };
}

/** The name a page's own app is audited under: a node has one page, so it needs no name of its own. */
export const PAGE_PLACEMENT_ID: string = 'node_page';

/** The placement's name on its page: the zone's, the tab's or window's, or the page's. */
export function placementId(p: Placement): string {
  if (p.kind === 'zone') return p.zoneId;
  return p.kind === 'page' ? PAGE_PLACEMENT_ID : p.tabId;
}

const PHRASE: Readonly<Record<Placement['kind'], string>> = { zone: 'in a page', tab: 'in a tab', page: 'as a page', window: 'in a window' };

/** Where it runs, as a refusal says it: "in a page", "in a tab", "as a page", "in a window". */
export function placementPhrase(kind: Placement['kind']): string {
  return PHRASE[kind];
}

/** The size the app is given for a host measured at `measured`: a zone keeps its author's height. */
export function sizeIn(p: Placement, measured: PlacedSize): PlacedSize {
  const width: number = Math.max(1, Math.round(measured.width));
  return { width, height: p.kind === 'zone' ? p.height : Math.max(1, Math.round(measured.height)) };
}
