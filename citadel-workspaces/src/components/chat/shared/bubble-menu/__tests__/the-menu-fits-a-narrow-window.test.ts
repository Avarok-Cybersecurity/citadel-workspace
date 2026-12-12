import { describe, it, expect } from 'vitest';
import { fittingPoint, MENU_WIDTH_PX, type MenuPoint } from '../open-menu';

const PHONE_PX: number = 390;

/** Where the menu's left edge lands: to the right of the point, or flipped to its left where the right has no room. */
const left = ({ x }: MenuPoint, width: number): number => (x + MENU_WIDTH_PX <= width ? x : x - MENU_WIDTH_PX);

describe('fittingPoint', () => {
  it('finds a place on the screen for every point of a phone, the middle included', () => {
    for (const width of [360, PHONE_PX, 480, 1280]) {
      for (let x: number = 0; x <= width; x += 1) {
        const edge: number = left(fittingPoint({ x, y: 10 }, width), width);
        expect(edge).toBeGreaterThanOrEqual(0);
        expect(edge + MENU_WIDTH_PX).toBeLessThanOrEqual(width);
      }
    }
  });

  it('leaves the point where it was pressed when the menu fits there', () => {
    const point: MenuPoint = { x: 600, y: 40 };
    expect(fittingPoint(point, 1280)).toBe(point);
  });
});
