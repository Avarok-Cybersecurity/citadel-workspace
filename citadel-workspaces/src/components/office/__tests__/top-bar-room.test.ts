import { describe, it, expect } from 'vitest';
import { NAME_RESERVE_MAX_PX, topBarRoom, type TopBarMeasure } from '../top-bar-room';

// Test default (rationale): a desktop-sized box with one ancestor; each case overrides what it is about.
const room = (over: Partial<TopBarMeasure>): ReturnType<typeof topBarRoom> => topBarRoom({ boxPx: 800, gapPx: 8, trailFixedPx: 74, nameNaturalPx: 120, ...over });

describe('topBarRoom', () => {
  it('gives a short name its whole width and the group the rest', () => {
    expect(room({})).toEqual({ nameMinPx: 120, groupAvailablePx: 800 - 74 - 120 - 8 });
  });

  it('reserves at most 160px for a long name; the rest of it truncates before the group shrinks', () => {
    expect(room({ nameNaturalPx: 900 })).toEqual({ nameMinPx: NAME_RESERVE_MAX_PX, groupAvailablePx: 800 - 74 - 160 - 8 });
  });

  it('reserves a share of a narrow box', () => {
    expect(room({ boxPx: 140, trailFixedPx: 36, nameNaturalPx: 300 })).toEqual({ nameMinPx: 42, groupAvailablePx: 140 - 36 - 42 - 8 });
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
