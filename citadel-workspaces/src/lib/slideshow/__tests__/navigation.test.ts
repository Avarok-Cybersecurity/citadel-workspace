/**
 * A slideshow's navigation, with no React: where it starts, which ways it can go, what the primary
 * answer says, and what the keyboard's arrows ask for.
 */
import { describe, expect, it } from 'vitest';
import { afterPrimary, arrowIntent, canGo, firstSlide, go, isLast, primaryAction, type SlidePosition } from '../navigation';

const at = (index: number, count: number): SlidePosition => ({ index, count });

describe('a slideshow starts on its first slide', () => {
  it('starts at index 0 of its count', () => {
    expect(firstSlide(3)).toEqual(at(0, 3));
  });

  it('refuses a slideshow with nothing to show', () => {
    expect(() => firstSlide(0)).toThrow(/at least one slide/);
    expect(() => firstSlide(1.5)).toThrow(/at least one slide/);
  });
});

describe('the chevrons go only where there is a slide', () => {
  it('cannot go back from the first slide, or forward from the last', () => {
    expect(canGo(at(0, 3), 'back')).toBe(false);
    expect(canGo(at(0, 3), 'forward')).toBe(true);
    expect(canGo(at(1, 3), 'back')).toBe(true);
    expect(canGo(at(1, 3), 'forward')).toBe(true);
    expect(canGo(at(2, 3), 'back')).toBe(true);
    expect(canGo(at(2, 3), 'forward')).toBe(false);
  });

  it('a single slide goes nowhere', () => {
    expect(canGo(at(0, 1), 'back')).toBe(false);
    expect(canGo(at(0, 1), 'forward')).toBe(false);
  });

  it('steps one slide each way', () => {
    expect(go(at(0, 3), 'forward')).toEqual(at(1, 3));
    expect(go(at(2, 3), 'back')).toEqual(at(1, 3));
  });

  it('stays put at either end rather than leaving the deck', () => {
    expect(go(at(0, 3), 'back')).toEqual(at(0, 3));
    expect(go(at(2, 3), 'forward')).toEqual(at(2, 3));
  });
});

describe('the primary answer is Next until the last slide, where it is Finish', () => {
  it('names the action', () => {
    expect(primaryAction(at(0, 2))).toBe('next');
    expect(primaryAction(at(1, 2))).toBe('finish');
    expect(primaryAction(at(0, 1))).toBe('finish');
    expect(isLast(at(1, 2))).toBe(true);
    expect(isLast(at(0, 2))).toBe(false);
  });

  it('moves on, or finishes', () => {
    expect(afterPrimary(at(0, 2))).toEqual({ to: at(1, 2) });
    expect(afterPrimary(at(1, 2))).toEqual({ finished: true });
  });
});

describe('the arrow keys turn the page', () => {
  it('reads left and right, and nothing else', () => {
    expect(arrowIntent('ArrowLeft')).toBe('back');
    expect(arrowIntent('ArrowRight')).toBe('forward');
    expect(arrowIntent('ArrowUp')).toBeNull();
    expect(arrowIntent('Enter')).toBeNull();
  });
});
