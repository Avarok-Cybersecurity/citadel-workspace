import { describe, it, expect } from 'vitest';
import { NARROW_BOX_PX, NAME_READABLE_PX, NAME_RESERVE_MAX_PX, tabsFitBar, tabsRoom, topBarRoom, type BarMeasure, type TopBarMeasure } from '../top-bar-room';

// Test default (rationale): a desktop-sized box with one ancestor; each case overrides what it is about.
const room = (over: Partial<TopBarMeasure>): ReturnType<typeof topBarRoom> => topBarRoom({ boxPx: 800, gapPx: 8, trailFixedPx: 74, nameNaturalPx: 120, ...over });

describe('topBarRoom', () => {
  it('gives a short name its whole width and the group the rest', () => {
    expect(room({})).toEqual({ nameMinPx: 120, groupAvailablePx: 800 - 74 - 120 - 8 });
  });

  it('reserves at most 160px for a long name; the rest of it truncates before the group shrinks', () => {
    expect(room({ nameNaturalPx: 900 })).toEqual({ nameMinPx: NAME_RESERVE_MAX_PX, groupAvailablePx: 800 - 74 - 160 - 8 });
  });

  it('reserves a share of a box with room for faces', () => {
    expect(room({ boxPx: 420, trailFixedPx: 36, nameNaturalPx: 300 })).toEqual({ nameMinPx: 126, groupAvailablePx: 420 - 36 - 126 - 8 });
  });

  it('in a narrow box, gives the name all that the count leaves, up to its own width', () => {
    expect(room({ boxPx: 183, trailFixedPx: 33, nameNaturalPx: 300 })).toEqual({ nameMinPx: 183 - 33 - 8 - 44, groupAvailablePx: 44 });
    expect(room({ boxPx: 183, trailFixedPx: 33, nameNaturalPx: 60 })).toEqual({ nameMinPx: 60, groupAvailablePx: 183 - 33 - 60 - 8 });
    // A space one level down on a 768px tablet: its name whole, its people counted.
    expect(room({ boxPx: 330, trailFixedPx: 90, nameNaturalPx: 160 }).nameMinPx).toBe(160);
  });

  it('shares a wider box as before: the faces keep their room', () => {
    expect(room({ boxPx: NARROW_BOX_PX, trailFixedPx: 33, nameNaturalPx: 300 }).nameMinPx).toBe(120);
  });

  it('leaves the group nothing, never less, and the name what there is, when the box is full', () => {
    expect(room({ boxPx: 100, trailFixedPx: 90, nameNaturalPx: 300 })).toEqual({ nameMinPx: 10, groupAvailablePx: 0 });
    expect(room({ boxPx: 60, trailFixedPx: 90 })).toEqual({ nameMinPx: 0, groupAvailablePx: 0 });
  });

  it('never gives the group more because the name grew', () => {
    let previous: number = Infinity;
    for (let nameNaturalPx: number = 0; nameNaturalPx <= 400; nameNaturalPx += 10) {
      const groupAvailablePx: number = room({ nameNaturalPx }).groupAvailablePx;
      expect(groupAvailablePx).toBeLessThanOrEqual(previous);
      previous = groupAvailablePx;
    }
  });
});

// Test default (rationale): the bar measured beside a document at 1180px, three levels down; each case overrides its own part.
const fits = (tabsPx: number, over: Partial<BarMeasure>): boolean => tabsFitBar(tabsPx, tabsRoom({ innerPx: 928, actionsPx: 206, gapPx: 7, trailFixedPx: 216, nameNaturalPx: 500, ...over }));

describe('tabsFitBar', () => {
  it('lets the tabs up where the name stays readable beside them, to the pixel', () => {
    const left: number = 928 - 206 - 2 * 7 - 216 - NAME_READABLE_PX;
    expect(fits(left, {})).toBe(true);
    expect(fits(left + 1, {})).toBe(false);
  });

  it('keeps them on their own row at phone widths, whatever the name', () => {
    for (const innerPx of [332, 362]) for (const nameNaturalPx of [20, 500]) expect(fits(434, { innerPx, trailFixedPx: 36, nameNaturalPx })).toBe(false);
  });

  it('asks no more for a short name than its own width', () => {
    const left: number = 928 - 206 - 2 * 7 - 216 - 12;
    expect(fits(left, { nameNaturalPx: 12 })).toBe(true);
  });

  it('counts tabs past their share of the bar at that share, where their row scrolls', () => {
    expect(fits(5_000, { innerPx: 1_800 })).toBe(true);
    expect(fits(5_000, { innerPx: 928 })).toBe(false);
  });
});
