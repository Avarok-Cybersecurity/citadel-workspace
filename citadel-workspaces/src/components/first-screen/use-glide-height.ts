/**
 * The first screen's card follows the height of what it holds, so a change of content (the
 * silhouette filling in, the form giving way to "Welcome back") reads as the card growing or
 * shrinking rather than a jump. The outer box takes the inner one's measured height; the glide
 * itself is CSS (`sign-in-glide`, first-screen-card.css), which Lite and reduced motion take away.
 * Without ResizeObserver (jsdom) the box keeps its natural height.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface GlideHeight {
  inner: RefObject<HTMLDivElement>;
  /** The outer box's height; null until first measured, so the first frame is never held. */
  height: number | null;
}

export function useGlideHeight(): GlideHeight {
  const inner: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect((): (() => void) | undefined => {
    const el: HTMLDivElement | null = inner.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer: ResizeObserver = new ResizeObserver((): void => setHeight(el.offsetHeight));
    observer.observe(el);
    return (): void => observer.disconnect();
  }, []);
  return { inner, height };
}
