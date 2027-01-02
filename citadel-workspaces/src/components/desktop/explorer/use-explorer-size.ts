/** How much room the explorer has, in the three steps its layout knows, and how many tiles a line of its grid holds. */
import { useLayoutEffect, useState, type RefObject } from 'react';

export type ExplorerRoom = 'wide' | 'medium' | 'narrow';
export interface ExplorerSize { readonly room: ExplorerRoom; readonly tiles: number }

const NARROW: number = 560;
const MEDIUM: number = 760;
/** The sidebar's width in each step (explorer.css), and the least a tile takes. */
const SIDE: Record<ExplorerRoom, number> = { wide: 200, medium: 168, narrow: 0 };
const TILE: number = 116;
const PADDING: number = 40;

export function sizeFor(width: number): ExplorerSize {
  const room: ExplorerRoom = width <= NARROW ? 'narrow' : width <= MEDIUM ? 'medium' : 'wide';
  return { room, tiles: Math.max(1, Math.floor((width - SIDE[room] - PADDING) / TILE)) };
}

export function useExplorerSize(root: RefObject<HTMLElement>): ExplorerSize {
  const [size, setSize] = useState<ExplorerSize>((): ExplorerSize => sizeFor(MEDIUM + 1));
  useLayoutEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = root.current;
    if (el === null) return undefined;
    const measure = (): void => {
      const next: ExplorerSize = sizeFor(el.clientWidth);
      setSize((was: ExplorerSize): ExplorerSize => (was.room === next.room && was.tiles === next.tiles ? was : next));
    };
    measure();
    const watch: ResizeObserver = new ResizeObserver(measure);
    watch.observe(el);
    return (): void => watch.disconnect();
  }, [root]);
  return size;
}
