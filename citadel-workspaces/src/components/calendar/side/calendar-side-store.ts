/**
 * The Calendar beside every page (CalendarSideHost.tsx): whether the member put the desktop column
 * away, whether the phone's sheet is open, and how many open pages need the full width, which the
 * column steps aside for (the Calendar's own tab, where an event is made from scratch). One store
 * for the page, read by the column and by its top-bar button (CalendarSideButton.tsx).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { notifyEach } from '@/lib/notify-listeners';

export interface CalendarSideState {
  readonly putAway: boolean;
  readonly sheetOpen: boolean;
  readonly fullWidthPages: number;
}

let state: CalendarSideState = { putAway: false, sheetOpen: false, fullWidthPages: 0 };
const listeners: Set<() => void> = new Set();

function change(next: Partial<CalendarSideState>): void {
  state = { ...state, ...next };
  notifyEach(listeners, 'the Calendar column');
}

export const setPutAway = (putAway: boolean): void => change({ putAway });
export const setSheetOpen = (sheetOpen: boolean): void => change({ sheetOpen });

export function useCalendarSide(): CalendarSideState {
  return useSyncExternalStore((l: () => void): (() => void) => { listeners.add(l); return (): void => { listeners.delete(l); }; }, (): CalendarSideState => state);
}

/** While `active`, the page this is called from needs the full width: the Calendar column steps aside. */
export function useNeedsFullWidth(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    change({ fullWidthPages: state.fullWidthPages + 1, sheetOpen: false });
    return (): void => change({ fullWidthPages: state.fullWidthPages - 1 });
  }, [active]);
}
