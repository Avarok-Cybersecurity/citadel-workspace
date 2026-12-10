import { describe, it, expect } from 'vitest';
import {
  AVATAR_GROUP_SIZES, AVATAR_OVERLAP_PX, AVATAR_RING_PX, COUNT_PILL_PX, avatarGroupLabel, countText, faceInitials, fitAvatarGroup, labelFontPx, labelRoom,
  overflowText, stackWidthPx,
  type AvatarGroupFit, type AvatarGroupSize, type FitInput, type LabelRoom,
} from '../avatar-group-layout';

const NOUN: { one: string; many: string } = { one: 'member', many: 'members' };
// Test default (rationale): a 28px stack of at most five, with the 44px hit area of a button;
// each case overrides what it is about.
const fit = (over: Partial<FitInput>): AvatarGroupFit => fitAvatarGroup({ layout: 'stack', total: 12, max: 5, sizePx: 28, availablePx: null, minHitPx: 44, ...over });
const circles = (f: AvatarGroupFit): number => (f.mode === 'faces' ? f.faces + (f.overflow > 0 ? 1 : 0) : 0);

describe('fitAvatarGroup', () => {
  it('counts the "+N" circle inside max', () => {
    expect(fit({ total: 5 })).toMatchObject({ mode: 'faces', faces: 5, overflow: 0 });
    expect(fit({ total: 6 })).toMatchObject({ mode: 'faces', faces: 4, overflow: 2 });
  });

  it('never draws "+1"', () => {
    for (let total: number = 1; total <= 30; total += 1) {
      for (const availablePx of [null, 40, 60, 80, 100, 120, 200]) {
        const f: AvatarGroupFit = fit({ total, availablePx });
        if (f.mode === 'faces') expect(f.overflow === 0 || f.overflow >= 2).toBe(true);
      }
    }
  });

  it('accounts for every person in every mode', () => {
    for (const total of [0, 1, 2, 3, 5, 6, 12, 100]) {
      for (const availablePx of [null, 0, 30, 44, 50, 70, 200]) {
        const f: AvatarGroupFit = fit({ total, availablePx });
        expect(f.faces + f.overflow).toBe(total);
      }
    }
  });

  it('fits the room it is given, hit area included', () => {
    for (const availablePx of [0, 10, 43, 44, 47, 67, 68, 87, 88, 107, 108, 500]) {
      const f: AvatarGroupFit = fit({ availablePx });
      if (f.mode === 'hidden') expect(f.footprintPx).toBe(0);
      else expect(f.footprintPx).toBeLessThanOrEqual(availablePx);
      expect(f.footprintPx).toBe(f.mode === 'hidden' ? 0 : Math.max(f.widthPx, 44));
    }
  });

  it('never draws fewer circles for more room', () => {
    let previous: number = -1;
    let previousMode: number = -1;
    const rank: Record<AvatarGroupFit['mode'], number> = { hidden: 0, count: 1, faces: 2 };
    for (let availablePx: number = 0; availablePx <= 300; availablePx += 1) {
      const f: AvatarGroupFit = fit({ availablePx });
      expect(rank[f.mode]).toBeGreaterThanOrEqual(previousMode);
      if (f.mode === 'faces' && previousMode === rank.faces) expect(circles(f)).toBeGreaterThanOrEqual(previous);
      previous = circles(f);
      previousMode = rank[f.mode];
    }
  });

  it('shrinks faces first, then shows the count, then hides, one pixel short of each step', () => {
    const five: number = stackWidthPx(5, 28);
    const four: number = stackWidthPx(4, 28);
    const three: number = stackWidthPx(3, 28);
    expect(fit({ availablePx: five })).toMatchObject({ mode: 'faces', faces: 4, overflow: 8 });
    expect(fit({ availablePx: five - 1 })).toMatchObject({ mode: 'faces', faces: 3, overflow: 9 });
    expect(fit({ availablePx: four - 1 })).toMatchObject({ mode: 'faces', faces: 2, overflow: 10 });
    expect(fit({ availablePx: three })).toMatchObject({ mode: 'faces', faces: 2, overflow: 10 });
    // One face and a "+11" say less than the count: below three circles it is the pill.
    expect(fit({ availablePx: three - 1 })).toMatchObject({ mode: 'count', faces: 0, overflow: 12 });
    expect(fit({ availablePx: COUNT_PILL_PX[28] })).toMatchObject({ mode: 'count' });
    expect(fit({ availablePx: COUNT_PILL_PX[28] - 1 })).toMatchObject({ mode: 'hidden', faces: 0, widthPx: 0 });
  });

  it('draws one or two people whole, without a pill', () => {
    expect(fit({ total: 1, availablePx: 44 })).toMatchObject({ mode: 'faces', faces: 1, overflow: 0, widthPx: 28 });
    expect(fit({ total: 2, availablePx: stackWidthPx(2, 28) })).toMatchObject({ mode: 'faces', faces: 2, overflow: 0 });
  });

  it('draws nothing for nobody', () => {
    expect(fit({ total: 0 })).toEqual({ mode: 'hidden', faces: 0, overflow: 0, widthPx: 0, footprintPx: 0 });
  });

  it('is unconstrained with no room given', () => {
    expect(fit({ total: 100, availablePx: null })).toMatchObject({ mode: 'faces', faces: 4, overflow: 96 });
  });

  it('overlaps every size by its token', () => {
    for (const size of AVATAR_GROUP_SIZES) expect(stackWidthPx(2, size) - size).toBeLessThan(size);
    expect(stackWidthPx(3, 28)).toBe(28 + 2 * 23);
    expect(stackWidthPx(0, 28)).toBe(0);
  });

  it('refuses what it cannot draw', () => {
    expect(() => fit({ max: 1 })).toThrow(/max/);
    expect(() => fit({ total: -1 })).toThrow(/total/);
    expect(() => fit({ total: 1.5 })).toThrow(/total/);
    expect(() => fit({ sizePx: 30 as AvatarGroupSize })).toThrow(/size/);
    expect(() => fit({ layout: 'pie' })).toThrow(/pie/);
  });
});

describe('count text', () => {
  it('caps at 99+', () => {
    expect(overflowText(2, 28)).toBe('+2');
    expect(overflowText(99, 28)).toBe('+99');
    expect(overflowText(100, 28)).toBe('99+');
    expect(countText(12)).toBe('12');
    expect(countText(100)).toBe('99+');
  });
});

describe('the label of a circle', () => {
  it('says no more than its size can show', () => {
    expect(overflowText(9, 20)).toBe('+9');
    expect(overflowText(10, 20)).toBe('9+');
    expect(faceInitials('MW', 20)).toBe('M');
    expect(faceInitials('MW', 28)).toBe('MW');
  });

  it('sits between the circle before it and its own ring, at every size', () => {
    for (const size of AVATAR_GROUP_SIZES) {
      const covered: LabelRoom = labelRoom(size, false);
      const centre: number = size / 2 + covered.shiftPx;
      expect(centre - covered.widthPx / 2).toBeGreaterThan(AVATAR_OVERLAP_PX[size]);
      expect(centre + covered.widthPx / 2).toBeLessThan(size - AVATAR_RING_PX);
      expect(labelRoom(size, true).shiftPx).toBe(0);
    }
    expect(labelRoom(28, false)).toEqual({ widthPx: 19, shiftPx: 1.5 });
  });

  it('keeps its full size while it fits, and shrinks to fit when it does not', () => {
    expect(labelFontPx(16, 12, 20)).toBe(12);
    expect(labelFontPx(20, 12, 20)).toBe(12);
    expect(labelFontPx(24, 12, 20)).toBe(10);
    for (const naturalPx of [20.1, 22.69, 23.92, 29.4]) expect((labelFontPx(naturalPx, 12, 20) / 12) * naturalPx).toBeLessThanOrEqual(20);
  });
});

describe('avatarGroupLabel', () => {
  it('names one, two, three and twelve members', () => {
    expect(avatarGroupLabel({ total: 1, names: ['Alice Kim'], noun: NOUN })).toBe('1 member: Alice Kim');
    expect(avatarGroupLabel({ total: 2, names: ['Alice Kim', 'Marc Brown'], noun: NOUN })).toBe('2 members: Alice Kim and Marc Brown');
    expect(avatarGroupLabel({ total: 3, names: ['Alice Kim', 'Marc Brown', 'John Doe'], noun: NOUN })).toBe('3 members: Alice Kim, Marc Brown, and 1 other');
    expect(avatarGroupLabel({ total: 12, names: ['Alice Kim', 'Marc Brown', 'John Doe'], noun: NOUN })).toBe('12 members: Alice Kim, Marc Brown, and 10 others');
  });

  it('counts people whose names it was not given', () => {
    expect(avatarGroupLabel({ total: 12, names: ['Alice Kim'], noun: NOUN })).toBe('12 members: Alice Kim and 11 others');
    expect(avatarGroupLabel({ total: 12, names: [], noun: NOUN })).toBe('12 members');
  });
});
