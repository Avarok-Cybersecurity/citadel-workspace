/** What fingers do to the map's view: it follows the point between them, and grows as they part. Pure. */
import type { Point } from './layout';
import type { View } from './start-view';

export interface ZoomRange { min: number; max: number }
/** Where the fingers are: the point between them and how far apart, in px of the canvas; one finger is 0 apart. */
export interface Grip { at: Point; apart: number }

export function gripOf(fingers: readonly Point[]): Grip {
  const [a, b] = fingers;
  if (b === undefined) return { at: a, apart: 0 };
  return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], apart: Math.hypot(a[0] - b[0], a[1] - b[1]) };
}

/** `view` after the fingers went from one grip to another: what was between them stays between them. */
export function followFingers(view: View, from: Grip, to: Grip, range: ZoomRange): View {
  const grown: number = from.apart > 0 && to.apart > 0 ? to.apart / from.apart : 1;
  const zoom: number = Math.min(range.max, Math.max(range.min, view.zoom * grown));
  const kept: number = zoom / view.zoom;
  return { x: to.at[0] - (from.at[0] - view.x) * kept, y: to.at[1] - (from.at[1] - view.y) * kept, zoom };
}
