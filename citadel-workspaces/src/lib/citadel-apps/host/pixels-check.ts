/**
 * What one `CanvasPixels` may ask, judged before any of it is painted (the Rust
 * `calls/pixels.rs` `check`, held to the same corpus): every rectangle on the canvas, whole rows,
 * wholly inside the app's memory and the bytes it named, and the turn's limits. A turn is one
 * message the guest runs for (an event, a frame, a reply). Pure.
 */
import {
  LIMIT_PIXELS_AREA, LIMIT_PIXELS_PARTS, PIXEL_BYTES, PIXELS_MAX_AREA, PIXELS_MAX_PARTS, REFUSED_PIXELS_MEMORY, REFUSED_PIXELS_PLACE, REFUSED_PIXELS_ROW,
} from '../sdk/generated/AbiConstants';
import type { PixelPart } from '../sdk/generated/PixelPart';
import type { Refused } from './ports';

/** What a turn has put so far. */
export interface PixelsSpent {
  readonly parts: number;
  readonly area: number;
}

export const NOTHING_SPENT: PixelsSpent = { parts: 0, area: 0 };

/** A canvas in device pixels. */
export interface PixelExtent {
  readonly width: number;
  readonly height: number;
}

export type PixelsVerdict = { readonly ok: true; readonly spent: PixelsSpent } | { readonly ok: false; readonly refused: Refused };

/** Every field is a u32 (the schema's), so no sum or product here leaves the exact integers but rows by height, which is then past any memory. */
function partFault(p: PixelPart, memoryBytes: number, canvas: PixelExtent): Refused | null {
  const fits = (at: number, by: number, all: number): boolean => by > 0 && at + by <= all;
  if (!fits(p.x, p.width, canvas.width) || !fits(p.y, p.height, canvas.height)) return { policy: REFUSED_PIXELS_PLACE };
  const row: number = p.width * PIXEL_BYTES;
  if (p.row_bytes < row || p.row_bytes % PIXEL_BYTES !== 0) return { policy: REFUSED_PIXELS_ROW };
  if (p.row_bytes * (p.height - 1) + row > p.len || p.at + p.len > memoryBytes) return { policy: REFUSED_PIXELS_MEMORY };
  return null;
}

export function checkPixels(parts: readonly PixelPart[], memoryBytes: number, canvas: PixelExtent, spent: PixelsSpent): PixelsVerdict {
  const count: number = spent.parts + parts.length;
  if (count > PIXELS_MAX_PARTS) return { ok: false, refused: { limit: LIMIT_PIXELS_PARTS } };
  let area: number = spent.area;
  for (const p of parts) {
    const fault: Refused | null = partFault(p, memoryBytes, canvas);
    if (fault !== null) return { ok: false, refused: fault };
    area += p.width * p.height;
  }
  if (area > PIXELS_MAX_AREA) return { ok: false, refused: { limit: LIMIT_PIXELS_AREA } };
  return { ok: true, spent: { parts: count, area } };
}
