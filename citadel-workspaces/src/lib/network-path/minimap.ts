/**
 * Where the graph's minimap goes: the first corner no card reaches, so it never covers a card or
 * the tags drawn on a card's edges (live: it sat on the workspace server and its NAT tag). Never the
 * bottom left, where the zoom controls are; nowhere when every other corner has a card.
 */

export interface Box { left: number; top: number; right: number; bottom: number }
export interface CanvasSize { width: number; height: number }
export type MinimapCorner = 'bottom-right' | 'top-right' | 'top-left';

/** The minimap's size and its distance from the canvas's edges, in screen px. */
export const MINIMAP: Readonly<{ width: number; height: number; margin: number }> = { width: 150, height: 96, margin: 12 };
const CORNERS: readonly MinimapCorner[] = ['bottom-right', 'top-right', 'top-left'];
/** How far a card's tags reach past its top and bottom edges, in flow px (TopologyNodeCard's TAG). */
const TAG_REACH: number = 10;

export interface PlacedCard { position: { x: number; y: number }; width?: number; height?: number }
export interface View { x: number; y: number; zoom: number }

/** Each card's box on screen, tags included. */
export function cardBoxes(cards: readonly PlacedCard[], view: View): Box[] {
  return cards.map((c: PlacedCard): Box => {
    const left: number = view.x + c.position.x * view.zoom;
    const top: number = view.y + c.position.y * view.zoom;
    return {
      left, right: left + (c.width ?? 0) * view.zoom,
      top: top - TAG_REACH * view.zoom, bottom: top + ((c.height ?? 0) + TAG_REACH) * view.zoom,
    };
  });
}

function placeOf(corner: MinimapCorner, canvas: CanvasSize): Box {
  const { width, height, margin } = MINIMAP;
  const left: number = corner === 'top-left' ? margin : canvas.width - margin - width;
  const top: number = corner === 'bottom-right' ? canvas.height - margin - height : margin;
  return { left, top, right: left + width, bottom: top + height };
}

const overlaps = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0;

export function minimapCorner(cards: readonly Box[], canvas: CanvasSize): MinimapCorner | null {
  if (canvas.width <= 0 || canvas.height <= 0) return null;
  return CORNERS.find((c: MinimapCorner): boolean => !cards.some((card: Box): boolean => overlaps(card, placeOf(c, canvas)))) ?? null;
}
