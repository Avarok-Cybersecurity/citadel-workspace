/**
 * Where windows may be and how large: the smallest a window gets, the size a new one opens at,
 * the step each new one is offset by, and the rule that a window can never be put where its
 * title bar cannot be reached. Pure arithmetic on rects.
 */
import { APP_PLACE_MIN_H, WHO_SEES_ROOM } from '@/lib/citadel-apps/place-size';
import { TOKEN_LIMITS } from './looks/look-spec';
import type { Area, DeskWindow, Rect, WindowApp, WindowMode } from './window-types';

export const MIN_W: number = 320;
export const MIN_H: number = 220;
/** The title bar's height: the least of a window that stays inside the area's foot. */
export const TITLE_BAR: number = 36;
/** How much of a title bar stays inside the area's sides, so it can be taken hold of. */
export const REACH: number = 96;
export const CASCADE_STEP: number = 32;
const CASCADE_STEPS: number = 6;
const MARGIN: number = 24;
/** Where the first window's left edge opens: clear of the first column of icons, where there is room. */
const FIRST_X: number = 128;

const OPENS_AT: Record<WindowApp['kind'], { readonly w: number; readonly h: number }> = {
  launcher: { w: 720, h: 520 },
  files: { w: 920, h: 580 },
  about: { w: 460, h: 650 },
  app: { w: 880, h: 600 },
};

const within = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

export interface Size { readonly w: number; readonly h: number }
/** The file browser lays itself out for a page: narrower than this its bars no longer fit, so its window stops here. */
const FILES_MIN: Size = { w: 620, h: 360 };
const ANY_MIN: Size = { w: MIN_W, h: MIN_H };
/** An app's window holds its place: the place's own least height, the line that says who sees it, and the tallest title bar a look has. Lower than this the place's last control lay under the window's edge. */
const APP_MIN: Size = { w: MIN_W, h: APP_PLACE_MIN_H + WHO_SEES_ROOM + TOKEN_LIMITS.titleHeight.max };
/** The smallest a window of `app` may be made. */
export function minSizeOf(app: WindowApp): Size {
  return app.kind === 'files' ? FILES_MIN : app.kind === 'app' ? APP_MIN : ANY_MIN;
}

/** `rect` no smaller than `min` (a window's own smallest size), no larger than the area, and with its title bar in reach. */
export function clampRect(rect: Rect, area: Area, min: Size): Rect {
  const w: number = within(Math.round(rect.w), Math.min(min.w, area.w), area.w);
  const h: number = within(Math.round(rect.h), Math.min(min.h, area.h), area.h);
  const x: number = within(Math.round(rect.x), Math.min(0, REACH - w), Math.max(0, area.w - REACH));
  const y: number = within(Math.round(rect.y), 0, Math.max(0, area.h - TITLE_BAR));
  return { x, y, w, h };
}

/** Where the `nth` new window opens: its app's size, stepped down and right, back to the start after a few. */
export function openingRect(app: WindowApp, nth: number, area: Area): Rect {
  const size: { readonly w: number; readonly h: number } = OPENS_AT[app.kind];
  const min: Size = minSizeOf(app);
  const w: number = Math.min(size.w, Math.max(Math.min(min.w, area.w), area.w - 2 * MARGIN));
  const h: number = Math.min(size.h, Math.max(Math.min(min.h, area.h), area.h - 2 * MARGIN));
  const step: number = (nth % CASCADE_STEPS) * CASCADE_STEP;
  return clampRect({ x: Math.min(FIRST_X + step, Math.max(0, area.w - w)), y: Math.min(MARGIN + step, Math.max(0, area.h - h)), w, h }, area, min);
}

/** The rect a window is drawn at, whatever its mode. */
export function shownRect(win: DeskWindow, area: Area): Rect {
  if (win.mode === 'maximised') return { x: 0, y: 0, w: area.w, h: area.h };
  const half: number = Math.floor(area.w / 2);
  if (win.mode === 'left') return { x: 0, y: 0, w: half, h: area.h };
  if (win.mode === 'right') return { x: half, y: 0, w: area.w - half, h: area.h };
  return win.rect;
}

/** Which of a window's edges a pointer holds; a corner is two. */
export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * `start` with the held edge dragged by (dx, dy), in whole px. The opposite edge does not move: not
 * by a rounding, not at the smallest size, and not where the held edge meets the area's edge (or,
 * for a window already past it, stays where it was) or the title bar would leave reach. So for a
 * `start` that is a window's rect, `clampRect` has nothing left to change.
 */
export function resizedBy(start: Rect, edge: Edge, dx: number, dy: number, area: Area, min: Size): Rect {
  const right: number = start.x + start.w;
  const foot: number = start.y + start.h;
  const minW: number = Math.min(min.w, area.w);
  const minH: number = Math.min(min.h, area.h);
  let { x, y, w, h } = start;
  if (edge.includes('e')) w = within(Math.round(start.w + dx), Math.max(minW, REACH - start.x), Math.min(area.w, Math.max(right, area.w) - start.x));
  if (edge.includes('s')) h = within(Math.round(start.h + dy), minH, Math.min(area.h, Math.max(foot, area.h) - start.y));
  if (edge.includes('w')) { w = within(Math.round(start.w - dx), Math.max(minW, right - Math.max(0, area.w - REACH)), Math.min(area.w, right - Math.min(start.x, 0))); x = right - w; }
  if (edge.includes('n')) { h = within(Math.round(start.h - dy), Math.max(minH, foot - Math.max(0, area.h - TITLE_BAR)), Math.min(area.h, foot)); y = foot - h; }
  return { x, y, w, h };
}

/** How near an edge of the area a held window's pointer must be for letting go to snap it there. */
export const SNAP_EDGE: number = 14;

/** Where a window let go of with the pointer at (px, py) would snap; null inside the area. */
export function snapAt(px: number, py: number, area: Area): Exclude<WindowMode, 'normal'> | null {
  if (py <= SNAP_EDGE / 2) return 'maximised';
  if (px <= SNAP_EDGE) return 'left';
  if (px >= area.w - SNAP_EDGE) return 'right';
  return null;
}

/**
 * Where a window taken hold of at pointer x `px` starts moving from. One that is maximised or
 * snapped comes back to its own size under the pointer, at the same share of its width.
 */
export function heldRect(win: DeskWindow, px: number, area: Area): Rect {
  if (win.mode === 'normal') return win.rect;
  const shown: Rect = shownRect(win, area);
  const share: number = shown.w === 0 ? 0 : (px - shown.x) / shown.w;
  return { ...win.rect, x: Math.round(px - win.rect.w * share), y: shown.y };
}
