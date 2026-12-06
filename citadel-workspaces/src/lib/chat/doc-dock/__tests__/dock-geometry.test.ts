import { describe, expect, it } from 'vitest';
import { DOC_MIN_PX, DOCK_KEY_STEP_PX, DOCK_MAX_PX, DOCK_MIN_PX, DOCK_RESIZE_MAX_PX, dockFits, dockWidth, dockWidthRange, keyedDockWidth, type DockWidthRange } from '../dock-geometry';

describe('where the conversation can sit beside a document', () => {
  it('fits beside it from 800px of chat, which is a 1024px window beside the 16rem sidebar', () => {
    expect(DOC_MIN_PX + DOCK_MIN_PX).toBe(800);
    expect(dockFits(800)).toBe(true);
    expect(dockFits(799)).toBe(false);
  });

  it('does not fit on a phone or a small tablet', () => {
    expect(dockFits(390)).toBe(false);
    expect(dockFits(375)).toBe(false);
    expect(dockFits(768)).toBe(false);
  });

  it('takes a share of the chat between its least and its most', () => {
    expect(dockWidth(800, null)).toBe(DOCK_MIN_PX);
    expect(dockWidth(1056, null)).toBe(DOCK_MIN_PX);
    expect(dockWidth(1400, null)).toBe(392);
    expect(dockWidth(1776, null)).toBe(DOCK_MAX_PX);
  });

  it('always leaves the document its least width where the dock fits', () => {
    for (let width: number = 800; width <= 2600; width += 37) expect(width - dockWidth(width, null)).toBeGreaterThanOrEqual(DOC_MIN_PX);
  });

  it('refuses a width that is not one', () => {
    expect(() => dockWidth(Number.NaN, null)).toThrow();
    expect(() => dockFits(-1)).toThrow();
  });
});

describe('the conversation a person has dragged wider or narrower', () => {
  it('keeps the width they chose where the chat has room for it', () => {
    expect(dockWidth(1400, 500)).toBe(500);
    expect(dockWidth(1776, 333.4)).toBe(333);
  });

  it('never goes under its least width, nor so wide the document drops under its own', () => {
    expect(dockWidth(1400, 100)).toBe(DOCK_MIN_PX);
    expect(dockWidth(1000, 900)).toBe(1000 - DOC_MIN_PX);
    expect(dockWidth(2600, 2000)).toBe(DOCK_RESIZE_MAX_PX);
    for (let width: number = 800; width <= 2600; width += 37) {
      for (const chosen of [0.5, 320, 600, 5000]) expect(width - dockWidth(width, chosen)).toBeGreaterThanOrEqual(DOC_MIN_PX);
    }
  });

  it('has no room to move where the chat is only just wide enough for both', () => {
    expect(dockWidthRange(800)).toEqual({ min: DOCK_MIN_PX, max: DOCK_MIN_PX });
    expect(dockWidthRange(1024)).toEqual({ min: DOCK_MIN_PX, max: 1024 - DOC_MIN_PX });
    expect(dockWidthRange(1664)).toEqual({ min: DOCK_MIN_PX, max: DOCK_RESIZE_MAX_PX });
  });

  it('moves by the keys a window splitter answers, inside its range', () => {
    const range: DockWidthRange = { min: 320, max: 600 };
    expect(keyedDockWidth('ArrowLeft', 400, range)).toBe(400 + DOCK_KEY_STEP_PX);
    expect(keyedDockWidth('ArrowRight', 400, range)).toBe(400 - DOCK_KEY_STEP_PX);
    expect(keyedDockWidth('ArrowLeft', 595, range)).toBe(600);
    expect(keyedDockWidth('ArrowRight', 325, range)).toBe(320);
    expect(keyedDockWidth('Home', 400, range)).toBe(320);
    expect(keyedDockWidth('End', 400, range)).toBe(600);
    expect(keyedDockWidth('Enter', 400, range)).toBeNull();
  });

  it('refuses a chosen width that is not one', () => {
    expect(() => dockWidth(1400, Number.NaN)).toThrow();
  });
});
