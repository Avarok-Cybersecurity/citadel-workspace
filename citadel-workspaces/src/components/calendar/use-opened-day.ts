/**
 * A day opened from the Month (or Week) grid: the Day view on that date, with a way back to the
 * grid as it was. The way back is a Back control and the browser's own Back: opening the day adds
 * a history entry (the same address, marked), and leaving that entry puts the grid back.
 *
 * The router's own history state is kept as it is, with the mark beside it, so the page's routing
 * sees an ordinary entry for the address it is already on.
 */
import { useCallback, useEffect, useState } from 'react';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import { dateKey } from '@/lib/calendar/grid-keyboard';
import type { CalendarAction, CalendarView } from '@/lib/calendar/store';

const MARK: string = 'citadelCalendarDay';

/** Where the Back control returns to: the view and the day it was focused on. */
export interface DayReturn {
  view: CalendarView;
  cursor: CivilDate;
}

export interface OpenedDay {
  /** Null unless a day was opened from a grid and is still on screen. */
  from: DayReturn | null;
  open: (date: CivilDate) => void;
  back: () => void;
  /** The member chose another view themselves: there is no way back to keep. */
  forget: () => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const marked = (): boolean => isRecord(window.history.state) && MARK in window.history.state;

export function useOpenedDay(view: CalendarView, cursor: CivilDate, dispatch: (action: CalendarAction) => void): OpenedDay {
  const [from, setFrom] = useState<DayReturn | null>(null);
  const restore: (to: DayReturn) => void = useCallback((to: DayReturn): void => {
    dispatch({ type: 'focus', date: to.cursor });
    dispatch({ type: 'view', view: to.view });
    setFrom(null);
  }, [dispatch]);

  useEffect((): (() => void) | undefined => {
    if (from === null) return undefined;
    const onPop = (): void => { if (!marked()) restore(from); };
    window.addEventListener('popstate', onPop);
    return (): void => window.removeEventListener('popstate', onPop);
  }, [from, restore]);

  const open: (date: CivilDate) => void = useCallback((date: CivilDate): void => {
    setFrom({ view, cursor });
    dispatch({ type: 'focus', date });
    dispatch({ type: 'view', view: 'day' });
    const state: unknown = window.history.state;
    window.history.pushState({ ...(isRecord(state) ? state : {}), [MARK]: dateKey(date) }, '', window.location.href);
  }, [view, cursor, dispatch]);

  const back: () => void = useCallback((): void => {
    if (from === null) return;
    // Leaving the marked entry is what puts the grid back (onPop), so the browser's Back stays in step.
    if (marked()) window.history.back();
    else restore(from);
  }, [from, restore]);

  const forget: () => void = useCallback((): void => setFrom(null), []);
  return { from, open, back, forget };
}
