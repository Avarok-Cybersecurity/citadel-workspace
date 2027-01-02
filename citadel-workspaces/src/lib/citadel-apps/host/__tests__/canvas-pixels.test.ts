/**
 * An app's own pixels on the worker's canvas: read where they lie in its memory, painted only
 * when every part passes, counted per turn, and told to the page as its first drawing.
 */
import { describe, expect, it } from 'vitest';
import { PIXELS_MAX_PARTS } from '../../sdk/generated/AbiConstants';
import type { PixelPart } from '../../sdk/generated/PixelPart';
import type { CanvasRegion } from '../canvas-limits';
import { pixelRows, workerCanvas, type PixelRows, type WorkerCanvas } from '../canvas-pixels';
import { recordingSurface, type RecordingSurface } from './recording-surface';

const PAGE: number = 65_536;
const part = (over: Partial<PixelPart>): PixelPart => ({ at: 0, len: 4, row_bytes: 4, x: 0, y: 0, width: 1, height: 1, ...over });

interface World {
  readonly s: RecordingSurface;
  readonly canvas: WorkerCanvas;
  readonly told: (readonly CanvasRegion[])[];
  readonly memory: WebAssembly.Memory;
}

function world(): World {
  const s: RecordingSurface = recordingSurface();
  const told: (readonly CanvasRegion[])[] = [];
  const memory: WebAssembly.Memory = new WebAssembly.Memory({ initial: 1, maximum: 2 });
  return { s, told, memory, canvas: workerCanvas(() => s, memory, (list) => { told.push(list); }) };
}

describe('an app’s own pixels', () => {
  it('reports the bitmap in device pixels, with the scale', () => {
    expect(world().canvas.port.CanvasPixelSize({})).toEqual({ ok: { width: 600, height: 300, scale: 2 } });
  });

  it('paints each part from where it lies in memory, and nothing if one part is refused', () => {
    const { s, canvas } = world();
    const good: PixelPart = part({ at: 400, len: 400, row_bytes: 40, x: 7, y: 9, width: 10, height: 10 });
    expect(canvas.port.CanvasPixels({ parts: [good, part({ at: PAGE })] })).toEqual({ refused: { policy: 'pixels_memory' } });
    expect(s.calls).toEqual([]);
    expect(canvas.port.CanvasPixels({ parts: [good] })).toEqual({ ok: null });
    expect(s.calls).toEqual(['pixels 7 9 10x10 of 10 from 400']);
  });

  it('sees memory as it is now, after the app has grown it', () => {
    const { canvas, memory } = world();
    const beyond: { readonly parts: PixelPart[] } = { parts: [part({ at: PAGE })] };
    expect(canvas.port.CanvasPixels(beyond)).toEqual({ refused: { policy: 'pixels_memory' } });
    memory.grow(1);
    expect(canvas.port.CanvasPixels(beyond)).toEqual({ ok: null });
  });

  it('gives a turn its parts, and the next turn them again', () => {
    const { canvas } = world();
    const full: { readonly parts: PixelPart[] } = { parts: Array.from({ length: PIXELS_MAX_PARTS }, () => part({})) };
    expect(canvas.port.CanvasPixels(full)).toEqual({ ok: null });
    expect(canvas.port.CanvasPixels({ parts: [part({})] })).toEqual({ refused: { limit: 'pixels_parts' } });
    canvas.turn();
    expect(canvas.port.CanvasPixels(full)).toEqual({ ok: null });
  });

  it('tells the page it has drawn once, and leaves the regions a drawing named alone', () => {
    const fresh: World = world();
    void fresh.canvas.port.CanvasPixels({ parts: [part({})] });
    void fresh.canvas.port.CanvasPixels({ parts: [part({})] });
    expect(fresh.told).toEqual([[]]);
    const drew: World = world();
    void drew.canvas.port.CanvasDraw({ commands: [] });
    const before: number = drew.told.length;
    void drew.canvas.port.CanvasPixels({ parts: [part({})] });
    expect(drew.told.length).toBe(before);
  });

  it('is unavailable until a canvas is attached', () => {
    const canvas: WorkerCanvas = workerCanvas(() => null, new WebAssembly.Memory({ initial: 1 }), () => undefined);
    expect(canvas.port.CanvasPixels({ parts: [] })).toEqual({ refused: { unavailable: 'canvas' } });
    expect(canvas.port.CanvasPixelSize({})).toEqual({ refused: { unavailable: 'canvas' } });
  });
});

describe('pixelRows', () => {
  const shape = (r: PixelRows): readonly number[] => [r.rgba.byteOffset, r.rgba.byteLength, r.columns, r.rows, r.width, r.y];

  it('one view over the whole part, gaps and all, and no copy of it', () => {
    const memory: ArrayBuffer = new ArrayBuffer(100);
    const rows: readonly PixelRows[] = pixelRows(memory, part({ at: 0, len: 92, row_bytes: 20, y: 3, width: 3, height: 5 }));
    expect(rows.map(shape)).toEqual([[0, 100, 5, 5, 3, 3]]);
    expect(rows[0].rgba.buffer).toBe(memory);
  });

  it('a last row whose gap would pass the end of memory comes apart from the rest', () => {
    expect(pixelRows(new ArrayBuffer(100), part({ at: 8, len: 92, row_bytes: 20, y: 3, width: 3, height: 5 })).map(shape)).toEqual([[8, 80, 5, 4, 3, 3], [88, 12, 3, 1, 3, 7]]);
  });

  it('a single row takes only its pixels, however long its row is said to be', () => {
    expect(pixelRows(new ArrayBuffer(100), part({ at: 88, len: 12, row_bytes: 4_000_000_000, width: 3, height: 1 })).map(shape)).toEqual([[88, 12, 3, 1, 3, 0]]);
  });
});
