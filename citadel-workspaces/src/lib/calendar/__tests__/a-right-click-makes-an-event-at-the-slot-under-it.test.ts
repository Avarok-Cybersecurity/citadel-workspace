/** "New event here" (NewEventMenu.tsx): the half hour under the pointer, an hour long, in the day. */
import { describe, expect, it } from 'vitest';
import { slotAt, slotTimes } from '../slot-at-point';

describe('the slot under the pointer', () => {
  it('is the half hour the point falls in', () => {
    expect(slotAt(0, 1152)).toBe(0);
    expect(slotAt(9.5 * 48, 1152)).toBe(570);
    expect(slotAt(9.5 * 48 - 1, 1152)).toBe(540);
    expect(slotAt(13 * 96 + 47, 2304)).toBe(780);
  });

  it('stays in the day for a point on or past either edge', () => {
    expect(slotAt(-20, 1152)).toBe(0);
    expect(slotAt(1152, 1152)).toBe(1410);
    expect(slotAt(5000, 1152)).toBe(1410);
  });

  it('refuses a column with no height rather than guess', () => {
    expect(() => slotAt(10, 0)).toThrow(/no height/);
  });

  it('makes an hour from the slot, ending by midnight', () => {
    expect(slotTimes(570)).toEqual({ start: '09:30', end: '10:30' });
    expect(slotTimes(1410)).toEqual({ start: '23:30', end: '23:59' });
  });
});
