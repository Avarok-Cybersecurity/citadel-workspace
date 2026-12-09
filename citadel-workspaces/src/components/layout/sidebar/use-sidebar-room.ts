/**
 * How much room the sidebar has below everything it lists (member-dedupe.ts reads it): the
 * height its scroller shows less the height of what it holds (negative when it scrolls), and the
 * height of one of its rows. Measured from an element inside the sidebar, again whenever either
 * changes size; null until first measured.
 */
import { useEffect, useState, type RefObject } from 'react';

export interface SidebarRoom {
  readonly slackPx: number;
  readonly rowPx: number;
}

const SCROLLER: string = '[data-sidebar="content"]';
const ROW: string = '[data-sidebar="menu-item"]';

export function useSidebarRoom(inside: RefObject<HTMLElement>): SidebarRoom | null {
  const [room, setRoom] = useState<SidebarRoom | null>(null);
  useEffect(() => {
    const el: HTMLElement | null = inside.current;
    const scroller: HTMLElement | null = el?.closest<HTMLElement>(SCROLLER) ?? null;
    const held: HTMLElement | null = (scroller?.firstElementChild as HTMLElement | null) ?? null;
    if (scroller === null || held === null) return undefined;
    const measure = (): void => {
      const row: HTMLElement | null = scroller.querySelector<HTMLElement>(ROW);
      const rowPx: number = row?.getBoundingClientRect().height ?? 0;
      if (rowPx <= 0) return;
      const slackPx: number = Math.floor(scroller.clientHeight - held.getBoundingClientRect().height);
      setRoom((was: SidebarRoom | null) => (was !== null && was.slackPx === slackPx && was.rowPx === rowPx ? was : { slackPx, rowPx }));
    };
    const watch: ResizeObserver = new ResizeObserver(measure);
    watch.observe(scroller);
    watch.observe(held);
    measure();
    return (): void => watch.disconnect();
  }, [inside]);
  return room;
}
