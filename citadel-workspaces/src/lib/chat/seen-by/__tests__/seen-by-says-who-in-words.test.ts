/**
 * The row's accessible name, and the split of faces and "+N" for the row's size: at most five circles,
 * the fifth a "+N" when more than five have read there, and "+1" never (that circle draws the person).
 */
import { describe, it, expect } from 'vitest';
import { seenByLabel, SEEN_BY_MAX_CIRCLES, SEEN_BY_SIZE_PX } from '../seen-by-label';
import { fitAvatarGroup, type AvatarGroupFit } from '@/components/shared/avatar-group/avatar-group-layout';

const fit = (total: number): AvatarGroupFit =>
  fitAvatarGroup({ layout: 'stack', total, max: SEEN_BY_MAX_CIRCLES, sizePx: SEEN_BY_SIZE_PX, availablePx: null, minHitPx: 44 });

describe('the seen-by row in words', () => {
  it('names up to two people and counts the rest', () => {
    expect(seenByLabel(['Alice'])).toBe('Seen by Alice');
    expect(seenByLabel(['Alice', 'Bob'])).toBe('Seen by Alice and Bob');
    expect(seenByLabel(['Alice', 'Bob', 'Cy'])).toBe('Seen by Alice, Bob and 1 other');
    expect(seenByLabel(['Alice', 'Bob', 'Cy', 'Dee', 'Eve'])).toBe('Seen by Alice, Bob and 3 others');
  });

  it('refuses to describe nobody', () => {
    expect(() => seenByLabel([])).toThrow();
  });
});

describe('the seen-by faces and "+N"', () => {
  it('draws everyone up to five, then four faces and a "+N" fifth circle', () => {
    expect([1, 4, 5].map((n: number) => [fit(n).faces, fit(n).overflow])).toEqual([[1, 0], [4, 0], [5, 0]]);
    expect([fit(6).faces, fit(6).overflow]).toEqual([4, 2]);
    expect([fit(300).faces, fit(300).overflow]).toEqual([4, 296]);
  });
});
