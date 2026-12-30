/**
 * The window manager's rules, with no DOM: every action is applied to plain state against a room
 * of 1200 x 700, and the result read back. Nothing is mocked; there is nothing to mock.
 */
import { describe, expect, it } from 'vitest';
import { deskReducer, frontWindow } from '../window-reducer';
import { CASCADE_STEP, MIN_H, MIN_W, REACH, SNAP_EDGE, TITLE_BAR, heldRect, minSizeOf, resizedBy, shownRect, snapAt, type Size } from '../window-geometry';
import { APP_PLACE_MIN_H, WHO_SEES_ROOM } from '@/lib/citadel-apps/place-size';
import { TOKEN_LIMITS } from '../looks/look-spec';

const ANY: Size = minSizeOf({ kind: 'launcher' });
import { EMPTY_DESK, type Area, type DeskAction, type DeskState, type DeskWindow, type Rect, type WindowApp } from '../window-types';

const AREA: Area = { w: 1200, h: 700 };
const FILES: WindowApp = { kind: 'files' };
const KANBAN: WindowApp = { kind: 'app', appId: 'com.acme.kanban' };
const run = (actions: readonly DeskAction[], from: DeskState = EMPTY_DESK, area: Area = AREA): DeskState => actions.reduce((s: DeskState, a: DeskAction): DeskState => deskReducer(s, a, area), from);
const open = (app: WindowApp, reuse: boolean = false): DeskAction => ({ kind: 'open', app, reuse });
const order = (state: DeskState): number[] => state.windows.map((w: DeskWindow): number => w.id);
const win = (state: DeskState, id: number): DeskWindow => state.windows.find((w: DeskWindow): boolean => w.id === id) as DeskWindow;

describe('the window manager', () => {
  it('opens each window in front with the keyboard, a step down and right of the last', () => {
    const two: DeskState = run([open(FILES), open(KANBAN)]);
    expect(order(two)).toEqual([1, 2]);
    expect(two.focused).toBe(2);
    expect(win(two, 2).rect.x - win(two, 1).rect.x).toBe(CASCADE_STEP);
    expect(win(two, 2).rect.y - win(two, 1).rect.y).toBe(CASCADE_STEP);
  });

  it('opens a second window of the same app, unless asked to bring the open one forward', () => {
    expect(run([open(KANBAN), open(KANBAN)]).windows).toHaveLength(2);
    const reused: DeskState = run([open(KANBAN), open(FILES), open(KANBAN, true)]);
    expect(order(reused)).toEqual([2, 1]);
    expect(reused.focused).toBe(1);
    expect(run([open(KANBAN), open({ kind: 'app', appId: 'other.app' }, true)]).windows).toHaveLength(2);
  });

  it('brings a window to the front when it is focused, and shows it if it was put away', () => {
    const state: DeskState = run([open(FILES), open(KANBAN), { kind: 'minimise', id: 1 }, { kind: 'focus', id: 1 }]);
    expect(order(state)).toEqual([2, 1]);
    expect(win(state, 1).minimised).toBe(false);
    expect(state.focused).toBe(1);
  });

  it('moves a window anywhere its title bar can still be reached, and no further', () => {
    const base: DeskState = run([open(FILES)]);
    const w: number = win(base, 1).rect.w;
    const far: DeskState = run([{ kind: 'move', id: 1, x: 5000, y: 5000 }], base);
    expect(win(far, 1).rect.x).toBe(AREA.w - REACH);
    expect(win(far, 1).rect.y).toBe(AREA.h - TITLE_BAR);
    const off: DeskState = run([{ kind: 'move', id: 1, x: -5000, y: -5000 }], base);
    expect(win(off, 1).rect.x).toBe(REACH - w);
    expect(win(off, 1).rect.y).toBe(0);
  });

  it('resizes down to the smallest window and up to the room, never past either', () => {
    const base: DeskState = run([open(FILES)]);
    expect(win(run([{ kind: 'resize', id: 1, rect: { x: 10, y: 10, w: 5, h: 5 } }], base), 1).rect).toMatchObject(minSizeOf(win(base, 1).app));
    expect(win(run([{ kind: 'resize', id: 1, rect: { x: 0, y: 0, w: 9000, h: 9000 } }], base), 1).rect).toMatchObject({ w: AREA.w, h: AREA.h });
  });

  it('gives the keyboard to the next window when the front one is minimised or closed', () => {
    const three: DeskState = run([open(FILES), open(KANBAN), open({ kind: 'launcher' })]);
    const away: DeskState = run([{ kind: 'minimise', id: 3 }], three);
    expect(away.focused).toBe(2);
    expect(win(away, 3).minimised).toBe(true);
    expect(run([{ kind: 'close', id: 2 }], away).focused).toBe(1);
    expect(run([{ kind: 'minimise', id: 2 }, { kind: 'minimise', id: 1 }], away).focused).toBeNull();
    expect(order(run([{ kind: 'close', id: 3 }], three))).toEqual([1, 2]);
  });

  it('answers a press on its switcher: the front window goes away, any other comes to the front', () => {
    const two: DeskState = run([open(FILES), open(KANBAN)]);
    const pressedFront: DeskState = run([{ kind: 'switch', id: 2 }], two);
    expect(win(pressedFront, 2).minimised).toBe(true);
    expect(pressedFront.focused).toBe(1);
    const back: DeskState = run([{ kind: 'switch', id: 2 }], pressedFront);
    expect(back.focused).toBe(2);
    expect(win(back, 2).minimised).toBe(false);
    expect(run([{ kind: 'switch', id: 1 }], two).focused).toBe(1);
  });

  it('maximises over the whole room and comes back to the rect it had', () => {
    const base: DeskState = run([open(FILES), { kind: 'move', id: 1, x: 100, y: 80 }]);
    const before: DeskWindow = win(base, 1);
    const max: DeskState = run([{ kind: 'toggle-maximise', id: 1 }], base);
    expect(shownRect(win(max, 1), AREA)).toEqual({ x: 0, y: 0, w: AREA.w, h: AREA.h });
    expect(shownRect(win(run([{ kind: 'toggle-maximise', id: 1 }], max), 1), AREA)).toEqual(before.rect);
  });

  it('snaps to a half of the room, and the two halves fill it side by side', () => {
    const state: DeskState = run([open(FILES), open(KANBAN), { kind: 'snap', id: 1, side: 'left' }, { kind: 'snap', id: 2, side: 'right' }], EMPTY_DESK, { w: 1201, h: 700 });
    const [left, right]: Rect[] = [shownRect(win(state, 1), { w: 1201, h: 700 }), shownRect(win(state, 2), { w: 1201, h: 700 })];
    expect(left).toEqual({ x: 0, y: 0, w: 600, h: 700 });
    expect(right).toEqual({ x: 600, y: 0, w: 601, h: 700 });
    // Snapping to the side it is on lets go; moving it lets go too.
    expect(win(run([{ kind: 'snap', id: 1, side: 'left' }], state), 1).mode).toBe('normal');
    expect(win(run([{ kind: 'move', id: 2, x: 40, y: 40 }], state), 2).mode).toBe('normal');
  });

  it('cycles through the shown windows, each getting its turn, and back again', () => {
    const three: DeskState = run([open(FILES), open(KANBAN), open({ kind: 'launcher' }), { kind: 'minimise', id: 1 }]);
    expect(three.focused).toBe(3);
    const next: DeskState = run([{ kind: 'cycle', back: false }], three);
    expect(next.focused).toBe(2);
    expect(run([{ kind: 'cycle', back: false }], next).focused).toBe(3);
    expect(run([{ kind: 'cycle', back: true }], next).focused).toBe(3);
    expect(win(next, 1).minimised).toBe(true);
  });

  it('brings every window back inside a room that shrank', () => {
    const wide: DeskState = run([open(FILES), { kind: 'move', id: 1, x: 1000, y: 600 }]);
    const small: Area = { w: 600, h: 400 };
    const fitted: DeskWindow = win(run([{ kind: 'fit' }], wide, small), 1);
    expect(fitted.rect.w).toBeLessThanOrEqual(small.w);
    expect(fitted.rect.h).toBeLessThanOrEqual(small.h);
    expect(fitted.rect.x).toBeLessThanOrEqual(small.w - REACH);
    expect(fitted.rect.y).toBeLessThanOrEqual(small.h - TITLE_BAR);
  });

  it('resizes from any edge with the opposite edge still, also at the smallest size', () => {
    const start = { x: 100, y: 100, w: 500, h: 400 } as const;
    expect(resizedBy(start, 'se', 40, 30, AREA, ANY)).toEqual({ x: 100, y: 100, w: 540, h: 430 });
    expect(resizedBy(start, 'nw', 40, 30, AREA, ANY)).toEqual({ x: 140, y: 130, w: 460, h: 370 });
    const squeezed: Rect = resizedBy(start, 'w', 900, 0, AREA, ANY);
    expect(squeezed).toEqual({ x: 100 + 500 - MIN_W, y: 100, w: MIN_W, h: 400 });
    expect(resizedBy(start, 'n', 0, 900, AREA, ANY)).toEqual({ x: 100, y: 100 + 400 - MIN_H, w: 500, h: MIN_H });
    // The top edge cannot be dragged above the room.
    expect(resizedBy(start, 'n', 0, -900, AREA, ANY)).toEqual({ x: 100, y: 0, w: 500, h: 500 });
  });

  it('snaps where a held window is let go: a side for a half, the top for the whole room', () => {
    expect(snapAt(SNAP_EDGE, 300, AREA)).toBe('left');
    expect(snapAt(AREA.w - SNAP_EDGE, 300, AREA)).toBe('right');
    expect(snapAt(600, 0, AREA)).toBe('maximised');
    expect(snapAt(600, 300, AREA)).toBeNull();
    expect(snapAt(SNAP_EDGE + 1, 300, AREA)).toBeNull();
  });

  it('gives a maximised window taken hold of its own size back, under the pointer', () => {
    const max: DeskState = run([open(FILES), { kind: 'toggle-maximise', id: 1 }]);
    const own: Rect = win(max, 1).rect;
    const held: Rect = heldRect(win(max, 1), 900, AREA);
    expect(held.w).toBe(own.w);
    expect(held.x).toBe(Math.round(900 - own.w * (900 / AREA.w)));
    expect(held.y).toBe(0);
    expect(heldRect(win(run([open(FILES)]), 1), 900, AREA)).toEqual(own);
  });

  it('keeps the file browser wide enough for its bars, and lets any other window go smaller', () => {
    const both: DeskState = run([open(FILES), open(KANBAN), { kind: 'resize', id: 1, rect: { x: 10, y: 10, w: 5, h: 5 } }, { kind: 'resize', id: 2, rect: { x: 10, y: 10, w: 5, h: 5 } }]);
    expect(win(both, 1).rect).toMatchObject(minSizeOf(FILES));
    expect(win(both, 2).rect).toMatchObject(minSizeOf(KANBAN));
    expect(minSizeOf(FILES).w).toBeGreaterThan(MIN_W);
    // In a room narrower than that, the room is the limit.
    expect(win(run([open(FILES)], EMPTY_DESK, { w: 400, h: 300 }), 1).rect).toMatchObject({ w: 400, h: 300 });
  });

  it('keeps an app\'s window high enough for its place: the place\'s own least height, the line that says who sees it, and the tallest title bar a look has', () => {
    expect(minSizeOf(KANBAN).h).toBe(APP_PLACE_MIN_H + WHO_SEES_ROOM + TOKEN_LIMITS.titleHeight.max);
    expect(minSizeOf(KANBAN).h).toBeGreaterThan(MIN_H);
    expect(minSizeOf({ kind: 'launcher' })).toEqual({ w: MIN_W, h: MIN_H });
  });
  it('opens a kept app window that was smaller at the new least size, and lets the room be the limit where it is lower', () => {
    const kept: DeskState = { ...EMPTY_DESK, nextId: 2, focused: 1, windows: [{ id: 1, app: KANBAN, rect: { x: 40, y: 40, w: 400, h: 220 }, mode: 'normal', minimised: false }] };
    expect(win(run([{ kind: 'fit' }], kept), 1).rect).toMatchObject({ w: 400, h: minSizeOf(KANBAN).h });
    expect(win(run([{ kind: 'fit' }], kept, { w: 900, h: 300 }), 1).rect.h).toBe(300);
  });
  it('is the same desktop after a fit that moves nothing', () => {
    const state: DeskState = run([open({ kind: 'files' }), open({ kind: 'launcher' })]);
    expect(deskReducer(state, { kind: 'fit' }, AREA)).toBe(state);
    expect(deskReducer(state, { kind: 'fit' }, { w: 500, h: 400 })).not.toBe(state);
  });

  it('ignores an action on a window that is not there', () => {
    const base: DeskState = run([open(FILES)]);
    for (const action of [{ kind: 'focus', id: 9 }, { kind: 'move', id: 9, x: 1, y: 1 }, { kind: 'minimise', id: 9 }, { kind: 'switch', id: 9 }, { kind: 'snap', id: 9, side: 'left' }] as const) {
      expect(run([action], base)).toBe(base);
    }
    expect(frontWindow([])).toBeNull();
  });
});
