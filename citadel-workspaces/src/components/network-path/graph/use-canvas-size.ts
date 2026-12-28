/**
 * The canvas's size, for placing tooltips, and its opening view: once when it is ready, and again only
 * when its size changes or the layout switches between wide and phone, so nothing else undoes a pan or a zoom.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';

/** `open` sets the opening view, and says whether the graph was ready for one. */
export function useCanvasSize(open: (width: number, height: number) => boolean, phone: boolean): { ref: RefObject<HTMLDivElement>; width: number; height: number } {
  const ref: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const openedAt: { current: string | null } = useRef<string | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  useEffect((): (() => void) | undefined => {
    const el: HTMLDivElement | null = ref.current;
    if (el === null) return undefined;
    let frame: number = 0;
    const openSoon = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame((): void => {
        const now: string = `${el.clientWidth}x${el.clientHeight} ${phone}`;
        if (openedAt.current !== now && open(el.clientWidth, el.clientHeight)) openedAt.current = now;
      });
    };
    openSoon();
    if (typeof ResizeObserver === 'undefined') return (): void => cancelAnimationFrame(frame);
    const observer: ResizeObserver = new ResizeObserver((): void => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
      openSoon();
    });
    observer.observe(el);
    return (): void => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [open, phone]);
  return { ref, ...size };
}
