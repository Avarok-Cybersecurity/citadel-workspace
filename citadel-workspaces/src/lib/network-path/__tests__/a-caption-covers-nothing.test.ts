/** A rate on a line stands where it covers no card and no other caption, or is not drawn. */
import { describe, expect, it } from 'vitest';
import { CARD, clearSpot, edgeGeometry, type Drawn, type Point, type Size } from '../layout';

const CAPTION: Size = { halfW: 80, halfH: 12 };
const along: readonly Point[] = edgeGeometry([0, 0], [1400, 0], [], CARD.wide).along;
const card = (x: number, y: number): Drawn => ({ at: [x, y], size: CARD.wide });

describe('a caption', () => {
  it('stands in the middle of a clear line', () => {
    expect(clearSpot(along, CAPTION, [])).toEqual(along[0]);
    expect(along[0][0]).toBeCloseTo(700);
  });

  it('moves along the line past a card on the middle, and is left out where every place is taken', () => {
    const spot: Point | null = clearSpot(along, CAPTION, [card(700, 0)]);
    expect(spot).not.toBeNull();
    expect(Math.abs((spot as Point)[0] - 700)).toBeGreaterThanOrEqual(CAPTION.halfW + CARD.wide.halfW);
    expect(clearSpot(along, CAPTION, [100, 300, 500, 700, 900, 1100, 1300].map((x: number): Drawn => card(x, 0)))).toBeNull();
  });
});
