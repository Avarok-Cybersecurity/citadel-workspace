/** A finger drawn sideways along a phone's bar goes one desktop on, by the same rule as two fingers on a trackpad; it may start on a button. */
import { useMemo, useRef, type MutableRefObject, type PointerEvent, type RefObject } from 'react';
import { swipePull, swipeTo } from '@/lib/desktop/edge-hold';
import { besideIn, type StripShell } from '../../strip-shell';

const START: number = 8;
type On = (event: PointerEvent<HTMLElement>) => void;
export function useBarSwipe(strip: StripShell, stage: RefObject<HTMLElement>): { onPointerDown: On; onPointerMove: On; onPointerUp: On; onPointerCancel: On } {
  const now: MutableRefObject<StripShell> = useRef<StripShell>(strip);
  now.current = strip;
  const held: MutableRefObject<{ id: number; x: number; pull: number } | null> = useRef<{ id: number; x: number; pull: number } | null>(null);
  return useMemo(() => {
    const end = (go: boolean): void => {
      const h: { pull: number } | null = held.current;
      const el: HTMLElement | null = stage.current;
      held.current = null;
      if (h === null || el === null || h.pull === 0) return;
      delete el.dataset.pulling;
      el.style.removeProperty('--desk-pull');
      const to: 'left' | 'right' | null = go ? swipeTo(h.pull, el.clientWidth) : null;
      if (to !== null) now.current.act({ kind: 'step', side: to, make: false });
    };
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>): void => { held.current = { id: e.pointerId, x: e.clientX, pull: 0 }; },
      onPointerMove: (e: PointerEvent<HTMLElement>): void => {
        const h: { id: number; x: number; pull: number } | null = held.current;
        const el: HTMLElement | null = stage.current;
        if (h === null || h.id !== e.pointerId || el === null) return;
        const dx: number = e.clientX - h.x;
        if (h.pull === 0) { if (Math.abs(dx) < START) return; now.current.near(); e.currentTarget.setPointerCapture(e.pointerId); el.dataset.pulling = 'true'; }
        h.pull = dx;
        el.style.setProperty('--desk-pull', `${swipePull(dx, besideIn(now.current, 'left') !== null, besideIn(now.current, 'right') !== null)}px`);
      },
      onPointerUp: (): void => end(true), onPointerCancel: (): void => end(false),
    };
  }, [stage]);
}
