/**
 * A held window at an edge of the desktop, in two stages: at once the half (or the whole) it would
 * snap to, and, held on, the way to the desktop beside it or, at the top, to the organisation. Pure:
 * where the pointer is and when it came there in, what to show and do out.
 */
import type { Area, Rect, WindowMode } from './window-types';

export type HoldZone = 'left' | 'right' | 'top';
const ENTER: Record<HoldZone, number> = { left: 24, right: 24, top: 20 };
const LEAVE: Record<HoldZone, number> = { left: 40, right: 40, top: 36 };
/** After this long in a zone the filling hold begins. */
export const HOLD_AFTER_MS: number = 300;
/** How long it fills. */
export const HOLD_FILL_MS: number = 900;

const depthIn = (zone: HoldZone, x: number, y: number, area: Area): number => (zone === 'left' ? x : zone === 'right' ? area.w - x : y);

/** The zone the pointer is in, having been in `was`: a zone is left farther out than it is entered, so a hand that shakes stays in it. */
export function zoneAt(x: number, y: number, area: Area, was: HoldZone | null): HoldZone | null {
  if (was !== null && depthIn(was, x, y, area) <= LEAVE[was]) return was;
  const near: HoldZone | undefined = (['top', 'left', 'right'] as const).find((z: HoldZone): boolean => depthIn(z, x, y, area) <= ENTER[z]);
  return near ?? null;
}

export const snapOf = (zone: HoldZone): Exclude<WindowMode, 'normal'> => (zone === 'top' ? 'maximised' : zone);

const LEDGE: Record<HoldZone, { readonly w: number; readonly h: number }> = { left: { w: 248, h: 88 }, right: { w: 248, h: 88 }, top: { w: 320, h: 68 } };
/** Where the ledge that says what holding on does comes out of the edge. */
export function ledgeRect(zone: HoldZone, area: Area): Rect {
  const w: number = Math.min(LEDGE[zone].w, area.w);
  const { h } = LEDGE[zone];
  if (zone === 'top') return { x: Math.round((area.w - w) / 2), y: 0, w, h };
  return { x: zone === 'left' ? 0 : area.w - w, y: Math.max(0, Math.round((area.h - h) / 2) - 28), w, h };
}

/** Past this share of the width a swipe goes one desktop on; short of it, it springs back. */
export const SWIPE_SHARE: number = 0.22;
/** How far the end of the strip gives. */
export const END_GIVE: number = 80;
export const swipePull = (dx: number, before: boolean, after: boolean): number => (dx > 0 && !before ? Math.min(END_GIVE, dx * 0.3) : dx < 0 && !after ? Math.max(-END_GIVE, dx * 0.3) : dx);
export const swipeTo = (pull: number, width: number): 'left' | 'right' | null => (Math.abs(pull) < width * SWIPE_SHARE ? null : pull > 0 ? 'left' : 'right');
