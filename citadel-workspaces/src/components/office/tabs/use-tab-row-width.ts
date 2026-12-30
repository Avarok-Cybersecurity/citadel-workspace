/**
 * The tab row's width with every tab in sight: what the bar must have room for before the row may
 * stand in it (top-bar-room.ts). Summed from the tabs and the controls beside them, not read off the
 * row, whose own width is whatever it was given. So it is the same wherever the row stands.
 */
import { useLayoutEffect, type RefObject } from 'react';

const widthOf = (el: Element): number => el.getBoundingClientRect().width;

function measure(row: HTMLElement, scroller: HTMLElement): number {
  // What the list holds, one by one: a tab, or a tab with its own "×" beside it.
  const list: Element = scroller.querySelector('[role="tablist"]') ?? scroller;
  const each: Element[] = [...list.children];
  const between: number = parseFloat(getComputedStyle(list).columnGap) || 0;
  const tabs: number = each.reduce((sum: number, tab: Element): number => sum + widthOf(tab), between * Math.max(0, each.length - 1));
  const controls: Element[] = [...row.children].filter((child: Element): boolean => child !== scroller);
  const gap: number = parseFloat(getComputedStyle(row).columnGap);
  return Math.ceil(controls.reduce((sum: number, control: Element): number => sum + widthOf(control), tabs) + (Number.isFinite(gap) ? gap : 0) * controls.length);
}

/** Reports on every render (the tabs may have changed) and whenever a part changes size on its own. */
export function useTabRowWidth(row: RefObject<HTMLElement>, scroller: RefObject<HTMLElement>, report: (widthPx: number) => void): void {
  useLayoutEffect(() => {
    const rowEl: HTMLElement | null = row.current;
    const scrollerEl: HTMLElement | null = scroller.current;
    if (rowEl === null || scrollerEl === null) return undefined;
    const update = (): void => report(measure(rowEl, scrollerEl));
    update();
    const observer: ResizeObserver | null = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    for (const part of [...rowEl.children, ...scrollerEl.querySelectorAll('[role="tab"]')]) observer?.observe(part);
    return (): void => observer?.disconnect();
  });
}
