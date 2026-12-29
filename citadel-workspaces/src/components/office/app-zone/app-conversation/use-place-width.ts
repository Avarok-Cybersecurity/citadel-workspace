/**
 * How much room the app's place has, which decides its layout: a page beside an open sidebar is
 * narrower than the window, so the window's width would not say it.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export type PlaceWidth = 'narrow' | 'middle' | 'wide';

/** `wide` holds the machines, the conversation and the work side by side; `middle` a row of machines above. */
const WIDE_PX: number = 900;
const MIDDLE_PX: number = 560;

const widthOf = (px: number): PlaceWidth => (px >= WIDE_PX ? 'wide' : px >= MIDDLE_PX ? 'middle' : 'narrow');

export function usePlaceWidth(): { place: RefObject<HTMLDivElement>; width: PlaceWidth } {
  const place: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<PlaceWidth>('narrow');
  useLayoutEffect(() => {
    const el: HTMLDivElement | null = place.current;
    if (el === null) return undefined;
    const read = (): void => setWidth(widthOf(el.clientWidth));
    read();
    const watch: ResizeObserver = new ResizeObserver(read);
    watch.observe(el);
    return (): void => watch.disconnect();
  }, []);
  return { place, width };
}
