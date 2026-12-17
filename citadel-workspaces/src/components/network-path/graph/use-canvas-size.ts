/**
 * The canvas's size, for placing tooltips, and a refit whenever it changes or the layout switches
 * between wide and phone: the graph always opens, and stays, wholly in view.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';

export function useCanvasSize(fit: () => void, phone: boolean): { ref: RefObject<HTMLDivElement>; width: number; height: number } {
  const ref: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  useEffect((): (() => void) | undefined => {
    const el: HTMLDivElement | null = ref.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    let frame: number = 0;
    const observer: ResizeObserver = new ResizeObserver((): void => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(el);
    return (): void => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [fit]);
  useEffect((): void => { requestAnimationFrame(fit); }, [phone, fit]);
  return { ref, ...size };
}
