/**
 * The tab in front stays in view in a row that scrolls sideways (a phone's title bar, a narrow
 * docked column): a chat that comes back with its second document in front showed the first and
 * an edge of the row, the chosen tab out of sight. Only the row scrolls, never the page.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

export function useActiveTabInView(activeTabId: string, tabCount: number): RefObject<HTMLDivElement> {
  const row: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useLayoutEffect((): void => {
    const scroller: HTMLDivElement | null = row.current;
    const active: Element | null = scroller?.querySelector('[aria-current="page"]')?.parentElement ?? null;
    if (scroller === null || !(active instanceof HTMLElement)) return;
    const left: number = active.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    const right: number = left + active.getBoundingClientRect().width;
    if (left < scroller.scrollLeft) scroller.scrollLeft = left;
    else if (right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth;
  }, [activeTabId, tabCount]);
  return row;
}
