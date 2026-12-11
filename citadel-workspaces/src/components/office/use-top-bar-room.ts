/**
 * Measures the node top bar and its trail box and hands the numbers to top-bar-room.ts.
 * The only DOM reading in the bar's layout; the rule itself is pure.
 *
 * Every number is one the group's own size cannot move: the box (its width comes from the bar), each
 * ancestor at its SMALLEST (min-width, or its width if it never shrinks), and the name's full text
 * width (scrollWidth of a truncating heading). So re-measuring after the group resizes gives the same
 * answer, and the observer settles instead of oscillating.
 */
import { useEffect, useState } from 'react';
import { tabsRoom, topBarRoom, type TabsRoom, type TopBarRoom } from './top-bar-room';

const CURRENT: string = '[data-testid="breadcrumb-current"]';

/** The trail's share of the bar, and what the bar offers the tabs. */
export interface BarRoom extends TopBarRoom {
  tabs: TabsRoom;
}

/** The measured parts. The bar is the trail box's parent; the actions are named in it. */
interface BarParts {
  box: HTMLElement;
  bar: HTMLElement;
  actions: HTMLElement;
}

function partsOf(box: HTMLElement): BarParts {
  const bar: HTMLElement | null = box.parentElement;
  const actions: HTMLElement | null = bar?.querySelector<HTMLElement>('[data-testid="office-header-actions"]') ?? null;
  if (bar === null || actions === null) throw new Error('the trail box is not in a node top bar with its actions');
  return { box, bar, actions };
}

function px(value: string): number {
  const n: number = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

function measure({ box, bar, actions }: BarParts): BarRoom | null {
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
  // scrollWidth is rounded to a whole pixel: half a pixel short draws an ellipsis and costs three letters.
  const nameNaturalPx: number = name.scrollWidth + 1;
  const barStyle: CSSStyleDeclaration = getComputedStyle(bar);
  return {
    ...topBarRoom({ boxPx: box.clientWidth, gapPx: px(getComputedStyle(box).columnGap), trailFixedPx, nameNaturalPx }),
    tabs: tabsRoom({
      innerPx: bar.clientWidth - px(barStyle.paddingLeft) - px(barStyle.paddingRight),
      actionsPx: actions.getBoundingClientRect().width, gapPx: px(barStyle.columnGap), trailFixedPx, nameNaturalPx,
    }),
  };
}

function sameRoom(a: BarRoom, b: BarRoom): boolean {
  return a.nameMinPx === b.nameMinPx && a.groupAvailablePx === b.groupAvailablePx && a.tabs.freePx === b.tabs.freePx && a.tabs.mostPx === b.tabs.mostPx;
}

/** Null until the box is on screen and measured. `title` and `folded` re-measure when the trail's text or shape changes. */
export function useTopBarRoom(box: HTMLElement | null, title: string, folded: boolean): BarRoom | null {
  const [room, setRoom] = useState<BarRoom | null>(null);
  useEffect(() => {
    if (box === null) return undefined;
    const parts: BarParts = partsOf(box);
    const update = (): void => {
      const next: BarRoom | null = measure(parts);
      setRoom((prev: BarRoom | null): BarRoom | null => (prev !== null && next !== null && sameRoom(prev, next) ? prev : next));
    };
    update();
    const observer: ResizeObserver = new ResizeObserver(update);
    // The actions change width on their own (Edit becomes Cancel and Save Changes).
    for (const part of [parts.box, parts.bar, parts.actions]) observer.observe(part);
    // A web font arriving changes the name's width without resizing the box.
    let live: boolean = true;
    void document.fonts?.ready.then((): void => { if (live) update(); });
    return (): void => { live = false; observer.disconnect(); };
  }, [box, title, folded]);
  return room;
}
