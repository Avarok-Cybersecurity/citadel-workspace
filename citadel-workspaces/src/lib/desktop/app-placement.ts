/**
 * Where an app opens when it is opened from a desktop, read from the surfaces its signed manifest
 * declares and nothing else. Pure, and the one place this is decided: a surface that declares an
 * app as made for the desktop (a later addition to `AppSurface`) is one more line here.
 */
import type { AppSurface } from 'citadel-workspace-client-ts';

export type DeskPlacement =
  /** In a window of the desktop, drawing as it draws in a tab. */
  | { readonly kind: 'window' }
  /** Nowhere on the desktop: the app declares no surface that fills a pane. */
  | { readonly kind: 'none' };

/** The surfaces that draw a whole pane, which is what a window holds. */
const FILLS_A_PANE: ReadonlySet<AppSurface> = new Set<AppSurface>(['node_tab', 'node_page', 'side_panel', 'canvas_pane']);

export function deskPlacementOf(surfaces: readonly AppSurface[]): DeskPlacement {
  return surfaces.some((surface: AppSurface): boolean => FILLS_A_PANE.has(surface)) ? { kind: 'window' } : { kind: 'none' };
}
