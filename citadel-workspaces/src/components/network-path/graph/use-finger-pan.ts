/**
 * Fingers on a graph that is part of a page. One dragged up or down scrolls the page, as anywhere
 * on it; dragged sideways it moves the graph, which it then follows every way. Two move and zoom
 * the graph. All of it is decided here rather than by React Flow, which would take one finger
 * whichever way it goes, and ignores two when either is on a line. The canvas needs
 * `touch-action: pan-y` for it (np-in-page).
 */
import { useEffect, type RefObject } from 'react';
import { gripOf, type Grip } from '@/lib/network-path/finger-view';
import type { Point } from '@/lib/network-path/layout';

/** How far a finger goes before its direction is known. */
const DECIDE_PX: number = 6;

/** `page`: the browser has this gesture; `undecided`: one finger that has not gone far enough to tell. */
type Holding = 'page' | 'undecided' | 'graph';

export function useFingerPan(ref: RefObject<HTMLElement>, on: boolean, follow: (from: Grip, to: Grip) => void): void {
  useEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = ref.current;
    if (el === null || !on) return undefined;
    let holding: Holding = 'page';
    let from: Grip = { at: [0, 0], apart: 0 };
    const grip = (e: TouchEvent): Grip => {
      const box: DOMRect = el.getBoundingClientRect();
      return gripOf([...e.touches].slice(0, 2).map((t: Touch): Point => [t.clientX - box.left, t.clientY - box.top]));
    };
    const start = (e: TouchEvent): void => {
      holding = e.touches.length === 1 ? 'undecided' : 'graph';
      from = grip(e);
      e.stopPropagation();
    };
    const move = (e: TouchEvent): void => {
      if (holding === 'page') return;
      const to: Grip = grip(e);
      if (holding === 'undecided') {
        const [dx, dy] = [to.at[0] - from.at[0], to.at[1] - from.at[1]];
        if (Math.hypot(dx, dy) < DECIDE_PX) return;
        holding = Math.abs(dy) > Math.abs(dx) ? 'page' : 'graph';
        if (holding === 'page') return;
      }
      if (e.cancelable) e.preventDefault();
      follow(from, to);
      from = to;
    };
    // One finger lifted of two: the other goes on from where it is.
    const end = (e: TouchEvent): void => { if (e.touches.length === 0) holding = 'page'; else from = grip(e); };
    el.addEventListener('touchstart', start, { capture: true, passive: true });
    el.addEventListener('touchmove', move, { capture: true, passive: false });
    el.addEventListener('touchend', end, { capture: true, passive: true });
    el.addEventListener('touchcancel', end, { capture: true, passive: true });
    return (): void => {
      el.removeEventListener('touchstart', start, { capture: true });
      el.removeEventListener('touchmove', move, { capture: true });
      el.removeEventListener('touchend', end, { capture: true });
      el.removeEventListener('touchcancel', end, { capture: true });
    };
  }, [ref, on, follow]);
}
