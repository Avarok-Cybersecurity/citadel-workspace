import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether an element is laid out narrower than `px`, kept current as it resizes: for a surface whose
 * room depends on what sits beside it (a sidebar, a docked pane), not on the window. A width of 0 is
 * an element not laid out (hidden, or no layout at all), which says nothing about room, so it is not
 * narrow.
 */
export function useNarrowerThan(ref: RefObject<HTMLElement>, px: number): boolean {
  const [narrow, setNarrow] = useState<boolean>(false);
  useLayoutEffect(() => {
    const el: HTMLElement | null = ref.current;
    if (el === null) return undefined;
    const measure = (): void => {
      const width: number = el.getBoundingClientRect().width;
      setNarrow(width > 0 && width < px);
    };
    measure();
    const observer: ResizeObserver | null = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return (): void => observer?.disconnect();
  }, [ref, px]);
  return narrow;
}
