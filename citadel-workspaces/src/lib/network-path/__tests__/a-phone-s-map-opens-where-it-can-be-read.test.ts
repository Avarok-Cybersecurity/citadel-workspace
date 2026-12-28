/** A phone's map opens readable, on this device and what it uses, with this device always whole. */
import { describe, expect, it } from 'vitest';
import { CARD, type Point } from '../layout';
import { READABLE_ZOOM, startView, type Room, type View } from '../start-view';

const ROOM: Room = { left: 10, top: 22, width: 338, height: 318 };
const seen = (v: View, [x, y]: Point): boolean => {
  const { halfW, halfH } = CARD.phone;
  const left: number = (x - halfW) * v.zoom + v.x; const right: number = (x + halfW) * v.zoom + v.x;
  const top: number = (y - halfH) * v.zoom + v.y; const bottom: number = (y + halfH) * v.zoom + v.y;
  const slack: number = 0.01;
  return left >= ROOM.left - slack && right <= ROOM.left + ROOM.width + slack && top >= ROOM.top - slack && bottom <= ROOM.top + ROOM.height + slack;
};

describe('where a phone\'s map opens', () => {
  it('shows this device whole and readable however far away its connections are', () => {
    for (const others of [[[430, 0]], [[-430, 300]], [[430, -300], [-430, 300]], []] as Point[][]) {
      const v: View = startView([0, 0], others, CARD.phone, ROOM);
      expect(v.zoom).toBeGreaterThanOrEqual(READABLE_ZOOM);
      expect(seen(v, [0, 0])).toBe(true);
    }
  });

  it('shows what is in use too where it fits, and leans towards it where it does not', () => {
    expect(seen(startView([0, 0], [[100, 120]], CARD.phone, ROOM), [100, 120])).toBe(true);
    // Too far right to fit: this device moves to the left edge, to show as much of the way as there is room for.
    const v: View = startView([0, 0], [[430, 0]], CARD.phone, ROOM);
    expect((0 - CARD.phone.halfW) * v.zoom + v.x).toBeCloseTo(ROOM.left);
  });
});
