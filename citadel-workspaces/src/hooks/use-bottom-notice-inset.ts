/**
 * The two halves of lib/bottom-notice-inset.ts for React: a floating notice reports what it
 * covers while it is shown, and a page reads the inset to pad its bottom by.
 */
import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';
import type { BottomNoticeInset } from '@/lib/bottom-notice-inset';

/** The gap kept between a page's last content and the top of a notice. */
const CLEARANCE_PX: number = 8;

export function useCoversBottom(name: string, ref: RefObject<HTMLElement | null>, shown: boolean, inset: BottomNoticeInset): void {
  useLayoutEffect(() => {
    const el: HTMLElement | null = ref.current;
    if (!shown || el === null) return undefined;
    const measure = (): void => inset.report(name, Math.max(0, window.innerHeight - el.getBoundingClientRect().top) + CLEARANCE_PX);
    measure();
    const observer: ResizeObserver | null = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);
    return (): void => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      inset.clear(name);
    };
  }, [name, ref, shown, inset]);
}

export function useBottomNoticeInset(inset: BottomNoticeInset): number {
  return useSyncExternalStore(inset.px.subscribe, inset.px.get);
}
