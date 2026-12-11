import { useLayoutEffect, type RefObject } from 'react';

/**
 * Publishes the agent strip's height as `--agent-strip-height` while it shows. The strip is fixed
 * and takes no space, so what lies under it adds this, as it does for the offline banner.
 * Measured, not fixed: the words wrap on a phone.
 */
export function useStripHeight(ref: RefObject<HTMLElement>, showing: boolean): void {
  useLayoutEffect(() => {
    const el: HTMLElement | null = ref.current;
    if (!showing || el === null) return undefined;
    const root: CSSStyleDeclaration = document.documentElement.style;
    const publish = (): void => root.setProperty('--agent-strip-height', `${el.offsetHeight}px`);
    publish();
    const observer: ResizeObserver = new ResizeObserver(publish);
    observer.observe(el);
    return (): void => {
      observer.disconnect();
      root.removeProperty('--agent-strip-height');
    };
  }, [ref, showing]);
}
