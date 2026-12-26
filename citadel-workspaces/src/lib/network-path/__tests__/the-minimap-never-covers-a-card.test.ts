/**
 * Live, agent 0.15.30: on a direct call the fitted graph put the workspace server in the canvas's
 * bottom right, and the minimap sat on it and its NAT tag. The minimap now takes the first corner
 * no card reaches (never the bottom left, where the zoom controls are), and none when every one is.
 */
import { describe, expect, it } from 'vitest';
import { cardBoxes, MINIMAP, minimapCorner, type Box, type CanvasSize } from '../minimap';

const CANVAS: CanvasSize = { width: 800, height: 500 };
/** A card filling a corner's minimap place, whichever corner. */
const at = (left: number, top: number): Box => ({ left, top, right: left + 120, bottom: top + 60 });
const BOTTOM_RIGHT: Box = at(CANVAS.width - 140, CANVAS.height - 80);
const TOP_RIGHT: Box = at(CANVAS.width - 140, 10);
const TOP_LEFT: Box = at(20, 10);
const CENTRE: Box = at(340, 220);

describe('the minimap never covers a card', () => {
  it('sits bottom right while nothing is there', () => {
    expect(minimapCorner([CENTRE], CANVAS)).toBe('bottom-right');
  });

  it('moves to the top right when a card is in the bottom right', () => {
    expect(minimapCorner([CENTRE, BOTTOM_RIGHT], CANVAS)).toBe('top-right');
  });

  it('moves to the top left when both right corners are taken', () => {
    expect(minimapCorner([BOTTOM_RIGHT, TOP_RIGHT], CANVAS)).toBe('top-left');
  });

  it('is hidden when every corner it may use has a card', () => {
    expect(minimapCorner([BOTTOM_RIGHT, TOP_RIGHT, TOP_LEFT], CANVAS)).toBeNull();
  });

  it('is hidden before the canvas has a size', () => {
    expect(minimapCorner([], { width: 0, height: 0 })).toBeNull();
  });

  it('counts a card that only grazes its margin as clear, and one a pixel inside as covered', () => {
    const left: number = CANVAS.width - MINIMAP.margin - MINIMAP.width;
    const top: number = CANVAS.height - MINIMAP.margin - MINIMAP.height;
    expect(minimapCorner([{ left: 0, top, right: left, bottom: top + 40 }], CANVAS)).toBe('bottom-right');
    expect(minimapCorner([{ left: 0, top, right: left + 1, bottom: top + 40 }], CANVAS)).toBe('top-right');
  });

  it('places cards on screen by the viewport, tags above and below included', () => {
    const [box]: Box[] = cardBoxes([{ position: { x: 100, y: 50 }, width: 192, height: 60 }], { x: 10, y: 20, zoom: 0.5 });
    // The card spans 96 x 30 on screen at (60, 45); its tags reach 9 flow px (4.5 px) past each edge.
    expect(box.left).toBe(60);
    expect(box.right).toBe(156);
    expect(box.top).toBeLessThanOrEqual(45 - 4.5);
    expect(box.bottom).toBeGreaterThanOrEqual(75 + 4.5);
  });
});
