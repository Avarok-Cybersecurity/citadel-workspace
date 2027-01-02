import { useLayoutEffect, useState, type RefObject } from 'react';

/** How wide `root` is, in whole CSS px; 0 until it is drawn. */
export function useTaskWidth(root: RefObject<HTMLElement>): number {
  const [width, setWidth] = useState<number>(0);
  useLayoutEffect((): (() => void) | undefined => {
    const element: HTMLElement | null = root.current;
    if (element === null) return undefined;
    const measure = (): void => setWidth(element.clientWidth);
    measure();
    const watch: ResizeObserver = new ResizeObserver(measure);
    watch.observe(element);
    return (): void => watch.disconnect();
  }, [root]);
  return width;
}
