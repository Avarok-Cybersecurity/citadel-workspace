import { describe, expect, it } from 'vitest';
import { overflowSplit, type OverflowGroup } from '../toolbar-overflow';

/** A group of `controls` 40px controls, 2px apart, with 10px of its own (padding, divider). */
const group = (controls: number): OverflowGroup => ({ chrome: 10, controls: Array.from({ length: controls }, (): number => 40), gap: 2 });

describe('how much of the toolbar stays in its row', () => {
  it('keeps every control, with no More, when the whole toolbar fits', () => {
    // 10 + 3*40 + 2*2 = 134 per group; 134 + 4 + 134 = 272.
    expect(overflowSplit({ groups: [group(3), group(3)], available: 272, more: 80, gap: 4 })).toEqual([3, 3]);
  });

  it('keeps the leading controls that fit beside More, splitting a group where it must', () => {
    // 272 does not fit in 270. Beside More the budget is 270 - 40 - 4 = 226: the first group (134), then
    // 4 + 10 + 40 reaches 188, and a second control (2 + 40) would reach 230.
    expect(overflowSplit({ groups: [group(3), group(3)], available: 270, more: 40, gap: 4 })).toEqual([3, 1]);
  });

  it('puts everything after the first control that does not fit in More, never a later, smaller one', () => {
    const wide: OverflowGroup = { chrome: 10, controls: [40, 200, 40], gap: 2 };
    expect(overflowSplit({ groups: [wide, group(1)], available: 200, more: 80, gap: 4 })).toEqual([1, 0]);
  });

  it('shows only More when not even the first control fits beside it', () => {
    expect(overflowSplit({ groups: [{ chrome: 10, controls: [300], gap: 2 }], available: 200, more: 80, gap: 4 })).toEqual([0]);
  });

  it('refuses measurements that are not widths', () => {
    expect(() => overflowSplit({ groups: [{ chrome: Number.NaN, controls: [1], gap: 0 }], available: 100, more: 80, gap: 4 })).toThrow();
    expect(() => overflowSplit({ groups: [group(1)], available: -1, more: 80, gap: 4 })).toThrow();
  });
});
