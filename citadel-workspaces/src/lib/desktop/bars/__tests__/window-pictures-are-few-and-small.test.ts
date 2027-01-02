import { describe, expect, it } from 'vitest';
import { PICTURE_LIMITS, canBePictured, emptied, leftBehind, onlyOf, pictureFor, pictureSize, withPicture, type Change, type PictureLimits, type Pictures } from '../window-pictures';

const held = (...ids: number[]): Pictures<string> => ids.map((id: number) => ({ id, picture: `p${id}` }));

describe('the pictures held of windows', () => {
  it('hold one to a window: a new one of the same window lets the old one go', () => {
    const change: Change<string> = withPicture(held(1, 2), { id: 1, picture: 'new' }, 24);
    expect(change.held.map((h) => h.picture)).toEqual(['p2', 'new']);
    expect(change.dropped).toEqual(['p1']);
  });
  it('are never more than the most allowed: the one taken longest ago goes first', () => {
    const change: Change<string> = withPicture(held(1, 2, 3), { id: 4, picture: 'p4' }, 3);
    expect(change.held.map((h) => h.id)).toEqual([2, 3, 4]);
    expect(change.dropped).toEqual(['p1']);
  });
  it('go with their windows: what is closed is let go, what is open stays', () => {
    const change: Change<string> = onlyOf(held(1, 2, 3), new Set([2]));
    expect([change.held.map((h) => h.id), change.dropped]).toEqual([[2], ['p1', 'p3']]);
  });
  it('can all be let go at once', () => {
    expect(emptied(held(1, 2))).toEqual({ held: [], dropped: ['p1', 'p2'] });
  });
  it('answer for a window with its picture, or with nothing', () => {
    expect([pictureFor(held(1, 2), 2), pictureFor(held(1, 2), 7)]).toEqual(['p2', null]);
  });
  it('the limits are the ones the note gives: 192 by 108, 24 of them, 3000 elements', () => {
    expect(PICTURE_LIMITS).toEqual({ width: 192, height: 108, most: 24, elements: 3000 });
  });
});

describe('what can be pictured', () => {
  const limits: PictureLimits = PICTURE_LIMITS;
  it('a window of our own elements can', () => {
    expect(canBePictured({ elements: 400, frames: 0, closedCanvases: 0 }, limits)).toBe(true);
  });
  it('a window with a frame in it cannot: the page does not see into a frame, and a picture with a hole would misstate the window', () => {
    expect(canBePictured({ elements: 400, frames: 1, closedCanvases: 0 }, limits)).toBe(false);
  });
  it('a window with a canvas the page may not read cannot', () => {
    expect(canBePictured({ elements: 400, frames: 0, closedCanvases: 1 }, limits)).toBe(false);
  });
  it('a window with more elements than the limit cannot, and one at the limit can', () => {
    expect([canBePictured({ elements: 3000, frames: 0, closedCanvases: 0 }, limits), canBePictured({ elements: 3001, frames: 0, closedCanvases: 0 }, limits)]).toEqual([true, false]);
  });
  it('a window that shows nothing cannot', () => {
    expect(canBePictured({ elements: 0, frames: 0, closedCanvases: 0 }, limits)).toBe(false);
  });
});

describe('the size of a picture', () => {
  it('fits inside the limit and keeps the window\'s shape', () => {
    expect(pictureSize(960, 540, PICTURE_LIMITS)).toEqual({ width: 192, height: 108 });
    expect(pictureSize(400, 800, PICTURE_LIMITS)).toEqual({ width: 54, height: 108 });
    expect(pictureSize(1600, 300, PICTURE_LIMITS)).toEqual({ width: 192, height: 36 });
  });
  it('is never larger than the window itself, and never nothing', () => {
    expect(pictureSize(100, 50, PICTURE_LIMITS)).toEqual({ width: 100, height: 50 });
    expect(pictureSize(0, 0, PICTURE_LIMITS)).toEqual({ width: 1, height: 1 });
  });
});

describe('when a picture is taken', () => {
  it('on leaving a window that stays open', () => {
    expect(leftBehind(3, 5, new Set([3, 5]))).toBe(3);
    expect(leftBehind(3, null, new Set([3]))).toBe(3);
  });
  it('not of a window that was closed, not when nothing was in front, not while the same window stays in front', () => {
    expect([leftBehind(3, 5, new Set([5])), leftBehind(null, 5, new Set([5])), leftBehind(5, 5, new Set([5]))]).toEqual([null, null, null]);
  });
});
