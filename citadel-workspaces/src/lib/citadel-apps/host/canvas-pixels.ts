/**
 * The worker's whole canvas: the drawing commands (canvas-port.ts) and an app's own pixels. The
 * pixels are read where they lie in the guest's memory, through a view that lives for the call;
 * the one copy is the browser's, into the bitmap. Nothing is painted unless every part passed
 * pixels-check.ts.
 */
import type { OpReplies } from '../sdk/generated/AbiConstants';
import { PIXEL_BYTES } from '../sdk/generated/AbiConstants';
import type { PixelPart } from '../sdk/generated/PixelPart';
import type { CanvasRegion } from './canvas-limits';
import { canvasPort, type CanvasSurface } from './canvas-port';
import { checkPixels, NOTHING_SPENT, type PixelsSpent, type PixelsVerdict } from './pixels-check';
import type { CanvasPort, PixelsPort, PortAnswer } from './ports';

/** Some rows of RGBA8, `columns` to a row, of which the first `width` go to (`x`, `y`) in device pixels. */
export interface PixelRows {
  readonly rgba: Uint8ClampedArray;
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** The part as the bitmap takes it: one piece, or its last row apart where the gap after it would run past memory. */
export function pixelRows(memory: ArrayBufferLike, p: PixelPart): readonly PixelRows[] {
  const columns: number = p.row_bytes / PIXEL_BYTES;
  const piece = (first: number, rows: number, across: number): PixelRows => ({
    rgba: new Uint8ClampedArray(memory, p.at + first * p.row_bytes, across * rows * PIXEL_BYTES), columns: across, rows, width: p.width, x: p.x, y: p.y + first,
  });
  const last: number = p.height - 1;
  if (last === 0) return [piece(0, 1, p.width)];
  if (p.at + p.row_bytes * p.height <= memory.byteLength) return [piece(0, p.height, columns)];
  return [piece(0, last, columns), piece(last, 1, p.width)];
}

export interface WorkerCanvas {
  readonly port: CanvasPort & PixelsPort;
  /** The guest is about to run: what it may put is whole again. */
  readonly turn: () => void;
}

/** `regions`: as canvasPort's; also told of an app's first pixels, so that the page knows it has drawn. */
export function workerCanvas(surface: () => CanvasSurface | null, memory: WebAssembly.Memory, regions: (list: readonly CanvasRegion[]) => void): WorkerCanvas {
  let spent: PixelsSpent = NOTHING_SPENT;
  let drawn: boolean = false;
  const painted = (list: readonly CanvasRegion[]): void => {
    drawn = true;
    regions(list);
  };
  const unavailable: PortAnswer<never> = { refused: { unavailable: 'canvas' } };
  return {
    turn: (): void => { spent = NOTHING_SPENT; },
    port: {
      ...canvasPort(surface, painted),
      CanvasPixelSize: (): PortAnswer<OpReplies['CanvasPixelSize']> => {
        const s: CanvasSurface | null = surface();
        return s === null ? unavailable : { ok: { width: s.pixels.width, height: s.pixels.height, scale: s.dpr } };
      },
      CanvasPixels: ({ parts }): PortAnswer<OpReplies['CanvasPixels']> => {
        const s: CanvasSurface | null = surface();
        if (s === null) return unavailable;
        const verdict: PixelsVerdict = checkPixels(parts, memory.buffer.byteLength, s.pixels, spent);
        if (!verdict.ok) return { refused: verdict.refused };
        spent = verdict.spent;
        for (const p of parts) for (const rows of pixelRows(memory.buffer, p)) s.pixels.put(rows);
        if (!drawn) painted([]);
        return { ok: null };
      },
    },
  };
}
