/**
 * Where an app appears (`apps_surfaces.rs`): each surface its signed manifest declares is drawn at
 * the scopes that have such a place, and the person installing it turns some of them off. Pure:
 * the store shows the declared surfaces, the install step offers them, the hosts read the choice.
 */
import type { AppSurface, InstallScope, ScopeKind } from 'citadel-workspace-client-ts';
import { scopeKindOf } from './chat-scope';
import { drawnAt } from './manifest/surface-places';

export { drawnAt };

/** How a surface is named to a person: "Appears as: a tab, a side panel". */
export const SURFACE_LABEL: Readonly<Record<AppSurface, string>> = {
  canvas_pane: 'a document editor',
  md_zone: 'a block in a document',
  node_tab: 'a tab',
  node_page: 'a whole page',
  side_panel: 'a side panel',
  top_bar: 'a button in the top bar',
  chat_card: 'cards in a chat',
};

/**
 * The surfaces an install has on: those its manifest declares and its installer did not turn
 * off (`chosen` is the stored choice, null for none), in the manifest's order. A release that no
 * longer declares a chosen surface drops it.
 */
export function surfacesOn(declared: readonly AppSurface[], chosen: readonly AppSurface[] | null): AppSurface[] {
  return chosen === null ? [...declared] : declared.filter((s: AppSurface): boolean => chosen.includes(s));
}

/** What an Install request carries for the toggles: nothing when every declared surface is on. */
export function surfacesToSend(declared: readonly AppSurface[], on: ReadonlySet<AppSurface>): AppSurface[] | null {
  const kept: AppSurface[] = declared.filter((s: AppSurface): boolean => on.has(s));
  return kept.length === declared.length ? null : kept;
}

/** "Appears as: a tab, a side panel", or that it shows nowhere when it declares no surface. */
export function appearsAs(declared: readonly AppSurface[]): string {
  return declared.length === 0 ? 'Runs in the background, with nothing on screen' : `Appears as: ${declared.map((s: AppSurface): string => SURFACE_LABEL[s]).join(', ')}`;
}

/** The declared surfaces an installer can turn on or off at `scope`: those drawn there. */
export function offeredAt(declared: readonly AppSurface[], scope: InstallScope): AppSurface[] {
  const kind: ScopeKind = scopeKindOf(scope);
  return declared.filter((s: AppSurface): boolean => drawnAt(s, kind));
}
