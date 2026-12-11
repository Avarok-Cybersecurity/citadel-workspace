/**
 * Measures the node top bar's trail box and hands the numbers to `topBarRoom` (top-bar-room.ts).
 * The only DOM reading in the bar's layout; the rule itself is pure.
 *
 * Every number is one the group's own size cannot move: the box (its width comes from the bar), each
 * ancestor at its SMALLEST (min-width, or its width if it never shrinks), and the name's full text
 * width (scrollWidth of a truncating heading). So re-measuring after the group resizes gives the same
 * answer, and the observer settles instead of oscillating.
 */
import { useEffect, useState } from 'react';
import { topBarRoom, type TopBarRoom } from './top-bar-room';

const CURRENT: string = '[data-testid="breadcrumb-current"]';

function px(value: string): number {
  const n: number = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

function measure(box: HTMLElement): TopBarRoom | null {
  const list: HTMLElement | null = box.querySelector('[data-testid="hierarchy-breadcrumbs"] > ol');
  const name: HTMLElement | null = box.querySelector(CURRENT);
  if (list === null || name === null) return null;
  const items: HTMLElement[] = [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.getBoundingClientRect().width > 0);
  let trailFixedPx: number = px(getComputedStyle(list).columnGap) * Math.max(0, items.length - 1);
  for (const item of items) {
    if (item.contains(name)) continue;
    const style: CSSStyleDeclaration = getComputedStyle(item);
    trailFixedPx += style.flexShrink === '0' ? item.getBoundingClientRect().width : px(style.minWidth);
  }
  return topBarRoom({ boxPx: box.clientWidth, gapPx: px(getComputedStyle(box).columnGap), trailFixedPx, nameNaturalPx: name.scrollWidth });
}

/** Null until the box is on screen and measured. `title` and `folded` re-measure when the trail's text or shape changes. */
export function useTopBarRoom(box: HTMLElement | null, title: string, folded: boolean): TopBarRoom | null {
  const [room, setRoom] = useState<TopBarRoom | null>(null);
  useEffect(() => {
    if (box === null) return undefined;
    const update = (): void => {
      const next: TopBarRoom | null = measure(box);
      setRoom((prev: TopBarRoom | null): TopBarRoom | null =>
        prev !== null && next !== null && prev.nameMinPx === next.nameMinPx && prev.groupAvailablePx === next.groupAvailablePx ? prev : next);
    };
    update();
    const observer: ResizeObserver = new ResizeObserver(update);
    observer.observe(box);
    // A web font arriving changes the name's width without resizing the box.
    let live: boolean = true;
    void document.fonts?.ready.then((): void => { if (live) update(); });
    return (): void => { live = false; observer.disconnect(); };
  }, [box, title, folded]);
  return room;
}
