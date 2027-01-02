/**
 * A start bar on a phone: one row that fits from 320 px, whatever is going on. What gives way is
 * the windows' plates down to two, then "of n" beside the desktop's number, then the second plate;
 * never a control.
 */
import { describe, expect, it } from 'vitest';
import { phoneLayout, type PhoneInput, type PhoneLayout } from '../phone-fit';

const busy = (widthPx: number, windows: number = 5, insetMost: number = 0): PhoneInput => ({ widthPx, windows, suspended: true, call: true, vpn: true, insetMost });

describe('a start bar on a phone', () => {
  it('shows three plates, how many windows there are and "of n" where there is room', () => {
    expect(phoneLayout(busy(430))).toMatchObject({ plates: 3, count: true, deskWords: true });
  });
  it('fits at every width from 320 with everything going on, and says how wide it is', () => {
    for (let w: number = 320; w <= 767; w += 1) for (const windows of [0, 1, 2, 3, 14]) {
      const fit: PhoneLayout = phoneLayout(busy(w, windows));
      expect(fit.widthPx, `${w}px, ${windows} windows`).toBeLessThanOrEqual(w);
    }
  });
  it('a row that floats stands in from the sides by what the screen can spare: all of it where there is room, none at 320, and still fits', () => {
    expect(phoneLayout(busy(390, 5, 16)).inset).toBe(16);
    expect(phoneLayout(busy(320, 5, 16)).inset).toBeLessThan(16);
    for (let w: number = 320; w <= 767; w += 1) for (const windows of [0, 1, 5, 14]) {
      const fit: PhoneLayout = phoneLayout(busy(w, windows, 16));
      expect(fit.widthPx + fit.inset, `${w}px, ${windows} windows`).toBeLessThanOrEqual(w);
    }
    expect(phoneLayout(busy(390)).inset).toBe(0);
  });
  it('gives way in order: plates to two, then the words, then the second plate', () => {
    const shapes: string[] = [];
    for (let w: number = 440; w >= 320; w -= 1) {
      const f: PhoneLayout = phoneLayout(busy(w));
      const shape: string = `${f.plates}${f.deskWords ? ' words' : ''}`;
      if (shapes[shapes.length - 1] !== shape) shapes.push(shape);
    }
    expect(shapes).toEqual(['3 words', '2 words', '2', '1']);
  });
  it('draws no windows chip with no window open, and no count for one', () => {
    expect(phoneLayout(busy(390, 0))).toMatchObject({ plates: 0, count: false });
    expect(phoneLayout(busy(390, 1))).toMatchObject({ plates: 1, count: false });
  });
  it('never shows more plates than there are windows', () => {
    expect(phoneLayout(busy(700, 2)).plates).toBe(2);
  });
});
