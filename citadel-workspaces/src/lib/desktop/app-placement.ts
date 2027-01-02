/**
 * Where an app opens when it is opened from a desktop, read from the surfaces its signed manifest
 * declares and nothing else. Pure, and the one place this is decided.
 */
import type { AppSurface } from 'citadel-workspace-client-ts';

export type DeskPlacement =
  /** In a window of the desktop, drawing what it draws on `surface`. */
  | { readonly kind: 'window'; readonly surface: AppSurface }
  /** Nowhere on the desktop: the app declares no surface that fills a pane. */
  | { readonly kind: 'none' };

/**
 * The surfaces that draw a whole pane, which is what a window holds, best first: the one made for
 * a window, then a tab, then the others.
 */
const FILLS_A_PANE: readonly AppSurface[] = ['desktop_window', 'node_tab', 'node_page', 'side_panel', 'canvas_pane'];

export function deskPlacementOf(surfaces: readonly AppSurface[]): DeskPlacement {
  const surface: AppSurface | undefined = FILLS_A_PANE.find((s: AppSurface): boolean => surfaces.includes(s));
  return surface === undefined ? { kind: 'none' } : { kind: 'window', surface };
}
