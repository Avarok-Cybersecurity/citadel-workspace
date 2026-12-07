/**
 * What dragging an image's handles makes of it, and where a dragged or dropped picture is
 * previewed. Pure: an image frame and a drag in page space (Pt100) in, a size, a crop or a box
 * out. A picture sits at its left edge on a line whose top the lines above fix and that grows
 * down to hold it, so whatever corner is dragged, its new box keeps the frame's top-left corner:
 * that is where the editor will draw it.
 */
import { CROP_WHOLE, type ImageCrop, type ImageFrame } from '@/lib/cdoc/editor/controller';
import type { PtRect } from '@/lib/cdoc/editor/editor-commands';

/** The smallest side a drag leaves an image, Pt100 (6 pt). */
export const MIN_IMAGE_SIDE: number = 600;
/** The least share of the picture a crop leaves on an axis, in a crop's unit (2%). */
export const MIN_CROP_KEPT: number = 2_000;
/** A picture whose size is not known yet (its bytes are still being dragged in): 2 by 1.5 inches. */
export const PLACEHOLDER_SIZE: { readonly width: number; readonly height: number } = { width: 14_400, height: 10_800 };

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type Edge = 'left' | 'top' | 'right' | 'bottom';

export const CORNERS: readonly Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
export const EDGES: readonly Edge[] = ['left', 'top', 'right', 'bottom'];

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The size after dragging `corner` by (`dx`, `dy`): the aspect ratio kept unless `free` (Shift held). */
export function resizedTo(frame: Size, corner: Corner, dx: number, dy: number, free: boolean): Size {
  const sx: number = corner.endsWith('right') ? 1 : -1;
  const sy: number = corner.startsWith('bottom') ? 1 : -1;
  const width: number = Math.max(MIN_IMAGE_SIDE, Math.round(frame.width + sx * dx));
  const height: number = Math.max(MIN_IMAGE_SIDE, Math.round(frame.height + sy * dy));
  if (free) return { width, height };
  // The axis the pointer moved further along, relative to the picture, sets the scale.
  const byWidth: boolean = Math.abs(sx * dx) / frame.width >= Math.abs(sy * dy) / frame.height;
  const scale: number = byWidth ? width / frame.width : height / frame.height;
  const fit: number = Math.max(scale, MIN_IMAGE_SIDE / frame.width, MIN_IMAGE_SIDE / frame.height);
  return { width: Math.round(frame.width * fit), height: Math.round(frame.height * fit) };
}

const NO_CROP: ImageCrop = { left: 0, top: 0, right: 0, bottom: 0 };

/** The whole picture's size at the scale the frame shows it. */
export function wholeSize(frame: Pick<ImageFrame, 'width' | 'height' | 'crop'>): Size {
  const c: ImageCrop = frame.crop ?? NO_CROP;
  return {
    width: (frame.width * CROP_WHOLE) / (CROP_WHOLE - c.left - c.right),
    height: (frame.height * CROP_WHOLE) / (CROP_WHOLE - c.top - c.bottom),
  };
}

/**
 * The crop after dragging `edge` by `delta` (page space, along the edge's axis; inward crops
 * more, outward gives back), never past the picture's own edge nor past the opposite crop.
 */
export function croppedTo(frame: Pick<ImageFrame, 'width' | 'height' | 'crop'>, edge: Edge, delta: number): ImageCrop | null {
  const c: ImageCrop = frame.crop ?? NO_CROP;
  const whole: Size = wholeSize(frame);
  const across: number = edge === 'left' || edge === 'right' ? whole.width : whole.height;
  const inward: number = edge === 'left' || edge === 'top' ? delta : -delta;
  const opposite: Record<Edge, Edge> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
  const most: number = CROP_WHOLE - c[opposite[edge]] - MIN_CROP_KEPT;
  const next: number = Math.min(Math.max(0, Math.round(c[edge] + (inward * CROP_WHOLE) / across)), Math.max(0, most));
  const crop: ImageCrop = { ...c, [edge]: next };
  return crop.left + crop.top + crop.right + crop.bottom === 0 ? null : crop;
}

/** The box a crop shows, in page space, for a frame drawn at `rect`: the crop's change taken from the dragged sides. */
export function croppedBox(frame: Pick<ImageFrame, 'width' | 'height' | 'crop' | 'rect'>, crop: ImageCrop | null): PtRect {
  const now: ImageCrop = frame.crop ?? NO_CROP;
  const next: ImageCrop = crop ?? NO_CROP;
  const whole: Size = wholeSize(frame);
  const dx = (side: Edge): number => ((next[side] - now[side]) * whole.width) / CROP_WHOLE;
  const dy = (side: Edge): number => ((next[side] - now[side]) * whole.height) / CROP_WHOLE;
  const x: number = frame.rect.x + dx('left');
  const y: number = frame.rect.y + dy('top');
  return { x, y, width: frame.rect.width - dx('left') - dx('right'), height: frame.rect.height - dy('top') - dy('bottom') };
}

/**
 * Where a picture of `size` lands for a caret at `caret`: its left edge at the caret, its top at
 * the line's. The line grows down to hold it; the lines above stay where they are.
 */
export function landedBox(caret: PtRect, size: Size): PtRect {
  return { x: caret.x, y: caret.y, width: size.width, height: size.height };
}

/** The box a resize shows, from the frame's top-left corner: the editor draws the picture there. */
export function resizedBox(rect: PtRect, size: Size): PtRect {
  return { x: rect.x, y: rect.y, width: size.width, height: size.height };
}
