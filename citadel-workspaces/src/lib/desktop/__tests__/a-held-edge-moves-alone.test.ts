/**
 * An edge or corner dragged anywhere: the opposite edge does not move by a pixel, and the rect is
 * one the window manager takes as it is, so what is drawn while it is held is what is kept.
 */
import { describe, expect, it } from 'vitest';
import { resizedBy, REACH, type Edge, type Size } from '../window-geometry';
import { deskReducer } from '../window-reducer';
import { EMPTY_DESK, type Area, type DeskState, type Rect } from '../window-types';

const AREA: Area = { w: 1200, h: 700 };
const MIN: Size = { w: 320, h: 220 };
const EDGES: readonly Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
/** Inside the room, at its corner, hanging off each side, off the foot, and at the smallest size. */
const STARTS: readonly Rect[] = [
  { x: 100, y: 100, w: 500, h: 400 }, { x: 0, y: 0, w: 1200, h: 700 }, { x: -300, y: 40, w: 500, h: 300 },
  { x: 1000, y: 40, w: 500, h: 300 }, { x: 200, y: 600, w: 400, h: 300 }, { x: 700, y: 300, w: 320, h: 220 },
];
const BY: readonly number[] = [-2000, -333.5, -40.25, -0.5, 0, 0.5, 7.75, 120.5, 2000];
const kept = (rect: Rect): Rect => {
  const desk: DeskState = { ...EMPTY_DESK, nextId: 2, focused: 1, windows: [{ id: 1, app: { kind: 'launcher' }, rect: STARTS[0], mode: 'normal', minimised: false }] };
  return deskReducer(desk, { kind: 'resize', id: 1, rect }, AREA).windows[0].rect;
};

describe('an edge held by a pointer', () => {
  it.each(EDGES)('%s: leaves the opposite edge where it is, wherever the pointer goes', (edge: Edge) => {
    for (const start of STARTS) for (const dx of BY) for (const dy of BY) {
      const next: Rect = resizedBy(start, edge, dx, dy, AREA, MIN);
      const said: string = `${JSON.stringify(start)} by ${dx},${dy}: ${JSON.stringify(next)}`;
      expect(edge.includes('w') ? next.x + next.w : next.x, said).toBe(edge.includes('w') ? start.x + start.w : start.x);
      expect(edge.includes('n') ? next.y + next.h : next.y, said).toBe(edge.includes('n') ? start.y + start.h : start.y);
      expect(kept(next), said).toEqual(next);
    }
  });

  it('stops at the edge of the room, and a window already past it grows no further out', () => {
    expect(resizedBy(STARTS[0], 'e', 9000, 0, AREA, MIN)).toMatchObject({ x: 100, w: 1100 });
    expect(resizedBy(STARTS[0], 'w', -9000, 0, AREA, MIN)).toMatchObject({ x: 0, w: 600 });
    expect(resizedBy(STARTS[0], 's', 0, 9000, AREA, MIN)).toMatchObject({ y: 100, h: 600 });
    expect(resizedBy(STARTS[3], 'e', 9000, 0, AREA, MIN)).toEqual(STARTS[3]);
    expect(resizedBy(STARTS[2], 'w', -9000, 0, AREA, MIN)).toEqual(STARTS[2]);
  });

  it('keeps the title bar in reach by stopping, not by moving the window', () => {
    expect(resizedBy(STARTS[2], 'e', -9000, 0, AREA, MIN)).toMatchObject({ x: -300, w: 300 + REACH });
  });
});
