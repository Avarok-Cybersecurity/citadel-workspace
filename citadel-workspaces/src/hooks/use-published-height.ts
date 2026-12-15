import { useLayoutEffect, type RefObject } from 'react';

/** Every element publishing a property, with its height: more than one may show at once. */
const publishers: Map<string, Map<symbol, number>> = new Map();

function write(property: string): void {
  const heights: Map<symbol, number> | undefined = publishers.get(property);
  const root: CSSStyleDeclaration = document.documentElement.style;
  if (heights === undefined || heights.size === 0) {
    root.removeProperty(property);
    return;
  }
  root.setProperty(property, `${Math.max(...heights.values())}px`);
}

/**
 * Publishes a fixed element's height as a custom property on <html> while it shows, so what lies
 * under it can make room: the element is fixed and takes none. Measured, not fixed: words wrap on
 * a phone. Where two publish one property at once (they share one place), the taller one counts.
 */
export function usePublishedHeight(ref: RefObject<HTMLElement>, showing: boolean, property: `--${string}`): void {
  useLayoutEffect(() => {
    const el: HTMLElement | null = ref.current;
    if (!showing || el === null) return undefined;
    const me: symbol = Symbol(property);
    const heights: Map<symbol, number> = publishers.get(property) ?? new Map<symbol, number>();
    publishers.set(property, heights);
    const publish = (): void => {
      heights.set(me, el.offsetHeight);
      write(property);
    };
    publish();
    const observer: ResizeObserver = new ResizeObserver(publish);
    observer.observe(el);
    return (): void => {
      observer.disconnect();
      heights.delete(me);
      write(property);
    };
  }, [ref, showing, property]);
}
