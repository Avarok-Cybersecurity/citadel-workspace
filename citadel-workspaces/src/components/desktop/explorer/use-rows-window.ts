/**
 * Follows the list's own size and scroll, and says which lines to draw. React hears of a scroll or
 * a resize only when it changes what is drawn: between, the browser moves the rows by itself.
 */
import { useCallback, useLayoutEffect, useReducer, useRef, type DispatchWithoutAction, type MutableRefObject, type RefObject } from 'react';
import { seenLines, type RowsLayout, type Seen } from '@/lib/explorer/rows-layout';

export interface RowsWindow {
  readonly seen: Seen;
  readonly onScroll: () => void;
  /** The height rows are seen in, under the head that stays at the top. */
  readonly room: () => number;
}

export function useRowsWindow(scroller: RefObject<HTMLElement>, layout: RowsLayout, head: number): RowsWindow {
  const at: MutableRefObject<{ scroll: number; height: number }> = useRef({ scroll: 0, height: 0 });
  const [, redraw]: [unknown, DispatchWithoutAction] = useReducer((n: number): number => n + 1, 0);
  const seen: Seen = seenLines(layout, at.current.scroll, at.current.height);
  const drawn: MutableRefObject<{ seen: Seen; layout: RowsLayout }> = useRef({ seen, layout });
  drawn.current = { seen, layout };
  const measure: () => void = useCallback((): void => {
    const el: HTMLElement | null = scroller.current;
    if (el === null) return;
    at.current = { scroll: el.scrollTop, height: Math.max(0, el.clientHeight - head) };
    const next: Seen = seenLines(drawn.current.layout, at.current.scroll, at.current.height);
    if (next.from !== drawn.current.seen.from || next.to !== drawn.current.seen.to) redraw();
  }, [scroller, head]);
  // A shorter list may have pulled the scroll up with it.
  useLayoutEffect(measure, [measure, layout]);
  useLayoutEffect((): (() => void) | undefined => {
    if (scroller.current === null) return undefined;
    const watch: ResizeObserver = new ResizeObserver(measure);
    watch.observe(scroller.current);
    return (): void => watch.disconnect();
  }, [scroller, measure]);
  const room: () => number = useCallback((): number => at.current.height, []);
  return { seen, onScroll: measure, room };
}
