import type { Area } from '../window-types';
/** The zones at a desktop's edges, where the ledge stands, and what a swipe comes to. */
import { describe, expect, it } from 'vitest';
import { ledgeRect, swipePull, swipeTo, zoneAt } from '../edge-hold';

const AREA: Area = { w: 1280, h: 700 };
describe('a held window at an edge', () => {
  it('enters within 24 px (20 at the top) and leaves past 40 (36)', () => {
    expect([zoneAt(24, 300, AREA, null), zoneAt(25, 300, AREA, null), zoneAt(1256, 300, AREA, null), zoneAt(600, 20, AREA, null)]).toEqual(['left', null, 'right', 'top']);
    expect([zoneAt(40, 300, AREA, 'left'), zoneAt(41, 300, AREA, 'left'), zoneAt(600, 36, AREA, 'top'), zoneAt(600, 37, AREA, 'top')]).toEqual(['left', null, 'top', null]);
  });
  it('has its ledge in the edge it is for', () => {
    expect(ledgeRect('right', AREA)).toEqual({ x: 1032, y: 278, w: 248, h: 88 });
    expect(ledgeRect('top', AREA)).toEqual({ x: 480, y: 0, w: 320, h: 68 });
  });
  it('goes on past 22 % of the width, and gives a little at an end', () => {
    expect([swipeTo(-282, 1280), swipeTo(-281, 1280), swipeTo(300, 1280)]).toEqual(['right', null, 'left']);
    expect([swipePull(-500, true, false), swipePull(-500, true, true), swipePull(900, false, true)]).toEqual([-80, -500, 80]);
  });
});
