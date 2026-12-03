import { describe, expect, it } from 'vitest';
import { DOC_MIN_PX, DOCK_MAX_PX, DOCK_MIN_PX, dockFits, dockWidth } from '../dock-geometry';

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
    expect(dockWidth(800)).toBe(DOCK_MIN_PX);
    expect(dockWidth(1056)).toBe(DOCK_MIN_PX);
    expect(dockWidth(1400)).toBe(392);
    expect(dockWidth(1776)).toBe(DOCK_MAX_PX);
  });

  it('always leaves the document its least width where the dock fits', () => {
    for (let width: number = 800; width <= 2600; width += 37) expect(width - dockWidth(width)).toBeGreaterThanOrEqual(DOC_MIN_PX);
  });

  it('refuses a width that is not one', () => {
    expect(() => dockWidth(Number.NaN)).toThrow();
    expect(() => dockFits(-1)).toThrow();
  });
});
