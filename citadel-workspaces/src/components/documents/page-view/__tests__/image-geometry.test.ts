/**
 * The image handles' arithmetic: a corner drag keeps the picture’s aspect unless Shift is held
 * and never goes below the smallest side; an edge drag in crop mode crops that side of the whole
 * picture, never past the opposite crop, and gives back what it drags outward; a picture lands
 * with its top-left corner at the caret’s line. And what a desktop drag offers.
 */
import { describe, expect, it } from 'vitest';
import type { ImageFrame } from '@/lib/cdoc/editor/controller';
import type { EditorPosition } from '@/lib/cdoc/editor/editor-commands';
import { croppedBox, croppedTo, landedBox, MIN_CROP_KEPT, MIN_IMAGE_SIDE, PLACEHOLDER_SIZE, resizedBox, resizedTo, wholeSize, type Size } from '../image-geometry';
import { carriesFiles, offersPictures, thumbnailSize } from '../use-picture-drop';

const P: EditorPosition = new Uint8Array([1]) as EditorPosition;
const frame = (crop: ImageFrame['crop'] = null): ImageFrame => ({
  from: P, to: P, contentId: 'c', width: 4000, height: 3000, crop, selected: true, rect: { x: 1000, y: 2000, width: 4000, height: 3000 },
});

describe('resizing by a corner', () => {
  it('keeps the aspect by the axis the pointer moved further along', () => {
    expect(resizedTo(frame(), 'bottom-right', 400, 0, false)).toEqual({ width: 4400, height: 3300 });
    expect(resizedTo(frame(), 'bottom-right', 0, 600, false)).toEqual({ width: 4800, height: 3600 });
    expect(resizedTo(frame(), 'top-left', 400, 10, false)).toEqual({ width: 3600, height: 2700 });
  });

  it('takes both sides as dragged with Shift', () => {
    expect(resizedTo(frame(), 'top-right', 1000, 500, true)).toEqual({ width: 5000, height: 2500 });
  });

  it('never goes below the smallest side, keeping the aspect', () => {
    const size: Size = resizedTo(frame(), 'bottom-right', -100_000, 0, false);
    expect(Math.min(size.width, size.height)).toBe(MIN_IMAGE_SIDE);
    expect(size.width / size.height).toBeCloseTo(4 / 3, 2);
    expect(resizedTo(frame(), 'bottom-left', 100_000, -100_000, true)).toEqual({ width: MIN_IMAGE_SIDE, height: MIN_IMAGE_SIDE });
  });

  it('is shown from the picture’s top-left corner, where the editor will draw it', () => {
    expect(resizedBox(frame().rect, { width: 8000, height: 6000 })).toEqual({ x: 1000, y: 2000, width: 8000, height: 6000 });
  });
});

describe('cropping by an edge', () => {
  it('crops the share of the whole picture the edge was dragged in', () => {
    expect(croppedTo(frame(), 'left', 1000)).toEqual({ left: 25_000, top: 0, right: 0, bottom: 0 });
    expect(croppedTo(frame(), 'bottom', -750)).toEqual({ left: 0, top: 0, right: 0, bottom: 25_000 });
  });

  it('gives back what an outward drag uncovers, and no crop at all is none', () => {
    const half: ImageFrame = frame({ left: 50_000, top: 0, right: 0, bottom: 0 });
    expect(wholeSize(half)).toEqual({ width: 8000, height: 3000 });
    expect(croppedTo(half, 'left', -2000)).toEqual({ left: 25_000, top: 0, right: 0, bottom: 0 });
    expect(croppedTo(half, 'left', -100_000)).toBeNull();
  });

  it('never crops past the opposite crop', () => {
    const right: ImageFrame = frame({ left: 0, top: 0, right: 60_000, bottom: 0 });
    expect(croppedTo(right, 'left', 100_000)?.left).toBe(100_000 - 60_000 - MIN_CROP_KEPT);
  });

  it('shows the box the crop leaves', () => {
    expect(croppedBox(frame(), { left: 25_000, top: 0, right: 0, bottom: 50_000 })).toEqual({ x: 2000, y: 2000, width: 3000, height: 1500 });
  });
});

describe('landing and dragging in', () => {
  it('puts a picture’s top-left corner at the caret’s line, which grows down to hold it', () => {
    expect(landedBox({ x: 700, y: 900, width: 0, height: 1200 }, { width: 3000, height: 2000 })).toEqual({ x: 700, y: 900, width: 3000, height: 2000 });
  });

  it('offers a file drag of pictures, or of types not yet known (Safari), and nothing else', () => {
    expect(carriesFiles(['text/plain'])).toBe(false);
    expect(carriesFiles(['Files'])).toBe(true);
    expect(offersPictures([{ kind: 'file', type: 'image/png' }, { kind: 'file', type: 'image/jpeg' }])).toBe(true);
    expect(offersPictures([{ kind: 'file', type: '' }])).toBe(true);
    expect(offersPictures([{ kind: 'file', type: 'image/png' }, { kind: 'file', type: 'application/pdf' }])).toBe(false);
    expect(offersPictures([{ kind: 'string', type: 'text/uri-list' }])).toBe(false);
  });

  it('shows a dropped picture’s thumbnail in its own aspect inside the placeholder', () => {
    expect(thumbnailSize({ width: 1170, height: 2532 })).toEqual({ width: Math.round(1170 * PLACEHOLDER_SIZE.height / 2532), height: PLACEHOLDER_SIZE.height });
    expect(thumbnailSize({ width: 4000, height: 1000 })).toEqual({ width: PLACEHOLDER_SIZE.width, height: 3600 });
  });
});
