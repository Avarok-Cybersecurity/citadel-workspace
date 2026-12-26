/** A finger or two on the map: what lies between them stays there, within the zoom allowed. */
import { describe, expect, it } from 'vitest';
import { followFingers, gripOf, type Grip, type ZoomRange } from '../finger-view';
import type { View } from '../start-view';

const VIEW: View = { x: 10, y: 20, zoom: 1 };
const RANGE: ZoomRange = { min: 0.25, max: 2.5 };
const under = (v: View, [x, y]: [number, number]): [number, number] => [(x - v.x) / v.zoom, (y - v.y) / v.zoom];

describe('fingers on the map', () => {
  it('moves with one, without zooming', () => {
    expect(followFingers(VIEW, gripOf([[50, 50]]), gripOf([[20, 65]]), RANGE)).toEqual({ x: -20, y: 35, zoom: 1 });
  });

  it('zooms with two about the point between them, wherever they take it', () => {
    const from: Grip = gripOf([[80, 100], [120, 100]]);
    const to: Grip = gripOf([[70, 130], [150, 130]]);
    const after: View = followFingers(VIEW, from, to, RANGE);
    expect(after.zoom).toBe(2);
    expect(under(after, [110, 130])).toEqual(under(VIEW, [100, 100]));
  });

  it('stops at the zoom allowed, still under the fingers', () => {
    const after: View = followFingers(VIEW, gripOf([[90, 100], [110, 100]]), gripOf([[0, 100], [200, 100]]), RANGE);
    expect(after.zoom).toBe(2.5);
    expect(under(after, [100, 100])).toEqual(under(VIEW, [100, 100]));
  });
});
