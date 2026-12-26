/**
 * A double-click belongs to the item its first click was on.
 *
 * The first click selects, and the inspector arrives beside the list (or over it, in a narrow
 * window): the second click then lands on the inspector, or in the grid on the tile that moved
 * under the pointer. Nothing opened, or an inspector button was pressed. The pair is followed
 * here, above both, by the browser's own click count.
 */
import { useRef, type MouseEvent, type MutableRefObject } from 'react';

const ITEM: string = '[data-vfs-item]';

export interface DoubleClickOrigin {
  onClickCapture: (e: MouseEvent) => void;
  onDoubleClickCapture: (e: MouseEvent) => void;
}

function pathUnder(e: MouseEvent): string | null {
  const item: Element | null = e.target instanceof Element ? e.target.closest(ITEM) : null;
  return item?.getAttribute('data-vfs-item') ?? null;
}

export function useDoubleClickOrigin(open: (path: string) => void): DoubleClickOrigin {
  const origin: MutableRefObject<string | null> = useRef<string | null>(null);
  /** The second click of a pair that began on an item it is no longer over. */
  const strayed = (e: MouseEvent): string | null => (origin.current !== null && pathUnder(e) !== origin.current ? origin.current : null);
  return {
    onClickCapture: (e: MouseEvent): void => {
      // Only a mouse's first click starts a pair; the keyboard's has a count of 0.
      if (e.detail < 2) origin.current = e.detail === 1 ? pathUnder(e) : null;
      else if (strayed(e) !== null) { e.preventDefault(); e.stopPropagation(); }
    },
    onDoubleClickCapture: (e: MouseEvent): void => {
      const path: string | null = strayed(e);
      if (path === null) return;
      e.stopPropagation();
      open(path);
    },
  };
}
