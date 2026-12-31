/** The places a window has been, with Back and Forward: going somewhere new drops what was forward. Pure. */
import { samePlace, type ExplorerPlace } from './place';

export interface PlaceHistory { readonly past: readonly ExplorerPlace[]; readonly here: ExplorerPlace; readonly future: readonly ExplorerPlace[] }

/** How many places Back remembers. */
const KEPT: number = 50;

export const startAt = (here: ExplorerPlace): PlaceHistory => ({ past: [], here, future: [] });

export function goTo(h: PlaceHistory, to: ExplorerPlace): PlaceHistory {
  // The same folder with another item pointed at: the place is not left, so Back does not stop at it twice.
  if (samePlace(h.here, to)) return { ...h, here: to };
  return { past: [...h.past, h.here].slice(-KEPT), here: to, future: [] };
}

export function goBack(h: PlaceHistory): PlaceHistory {
  const to: ExplorerPlace | undefined = h.past[h.past.length - 1];
  return to === undefined ? h : { past: h.past.slice(0, -1), here: to, future: [h.here, ...h.future] };
}

export function goForward(h: PlaceHistory): PlaceHistory {
  const [to, ...rest]: readonly ExplorerPlace[] = h.future;
  return to === undefined ? h : { past: [...h.past, h.here], here: to, future: rest };
}
