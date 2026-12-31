/** A window that takes a half, the whole room, or its own size again gets there in one short movement: its element has its new box at once, and is only drawn on the way to it. */
import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { Rect, WindowMode } from '@/lib/desktop/window-types';
import { documentMotionTier } from '@/lib/motion-state';

const SETTLE: KeyframeAnimationOptions = { duration: 260, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' };

export function useSettle(frame: RefObject<HTMLElement>, rect: Rect, mode: WindowMode): void {
  const was: MutableRefObject<{ rect: Rect; mode: WindowMode }> = useRef({ rect, mode });
  useLayoutEffect((): void => {
    const from: { rect: Rect; mode: WindowMode } = was.current;
    was.current = { rect, mode };
    const el: HTMLElement | null = frame.current;
    if (el === null || from.mode === mode || el.dataset.held !== undefined || documentMotionTier() !== 'full' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof el.animate !== 'function') return;
    el.animate([{ transformOrigin: '0 0', transform: `translate(${from.rect.x - rect.x}px, ${from.rect.y - rect.y}px) scale(${from.rect.w / rect.w}, ${from.rect.h / rect.h})` }, { transformOrigin: '0 0', transform: 'none' }], SETTLE);
  }, [frame, rect, mode]);
}
