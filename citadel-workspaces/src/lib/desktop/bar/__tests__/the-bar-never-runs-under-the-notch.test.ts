/** The bar's arithmetic: whatever is in it and however wide it is, both sides keep clear of the notch at its widest. */
import { describe, expect, it } from 'vitest';
import { fitMenus, NARROW, notchGrows, notchWidth, rowFaces, sideRoom, windowFolds, type BarShape, type MenusFit } from '../bar-room';

const shape = (deskW: number, merged: boolean = false, capsules: boolean = false): BarShape => ({ deskW, merged, capsules });

describe('the bar', () => {
  it('has the approved widths at each size', () => {
    expect([notchWidth(shape(1280), 'rest'), notchWidth(shape(1280), 'grown'), notchWidth(shape(1280), 'menu'), notchWidth(shape(1280), 'hint')]).toEqual([312, 416, 440, 440]);
    expect([notchWidth(shape(800), 'rest'), notchWidth(shape(420), 'menu')]).toEqual([248, 388]);
    expect([notchGrows(shape(1000)), notchGrows(shape(1000, true)), notchGrows(shape(1100, true)), notchGrows(shape(899))]).toEqual([true, false, true, false]);
    expect([rowFaces(1280), rowFaces(1099), rowFaces(899)]).toEqual([4, 2, 1]);
    expect([windowFolds(shape(NARROW - 1, true)), windowFolds(shape(NARROW - 1)), windowFolds(shape(NARROW, true))]).toEqual([true, false, false]);
  });

  it('keeps every side clear of the notch, grown where it grows', () => {
    for (let w: number = 320; w <= 2600; w += 7) for (const merged of [false, true]) for (const capsules of [false, true]) {
      const s: BarShape = shape(w, merged, capsules);
      const widest: number = notchWidth(s, notchGrows(s) ? 'grown' : 'rest');
      expect(2 * sideRoom(s) + widest).toBeLessThanOrEqual(Math.max(w, widest));
    }
  });

  it('shortens the name first, then folds the last menus into More, then everything into the chip', () => {
    const titles: number[] = [50, 50, 50, 50];
    const at = (room: number): MenusFit => fitMenus({ room, chip: 200, chipLeast: 100, titles, more: 60 });
    expect(at(500)).toEqual({ chip: 200, shown: 4, folded: false });
    expect(at(350)).toEqual({ chip: 150, shown: 4, folded: false });
    expect(at(299)).toMatchObject({ shown: 2, folded: false });
    expect(at(215)).toMatchObject({ shown: 1, folded: false });
    expect(at(200)).toEqual({ chip: 200, shown: 0, folded: true });
    for (let room: number = 100; room < 600; room += 1) {
      const { chip, shown, folded }: MenusFit = at(room);
      expect(chip + 50 * shown + (folded || shown === 4 ? 0 : 60)).toBeLessThanOrEqual(room);
    }
  });

  it('never folds a chip that has no menus', () => {
    expect(fitMenus({ room: 40, chip: 200, chipLeast: 100, titles: [], more: 60 })).toEqual({ chip: 100, shown: 0, folded: true });
    expect(fitMenus({ room: 240, chip: 200, chipLeast: 100, titles: [], more: 60 })).toEqual({ chip: 200, shown: 0, folded: false });
  });
});
