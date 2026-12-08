/**
 * The Calendar at all times (side-layout.ts): a column right of the page on a wide screen, a sheet
 * over it, opened from the top bar (CalendarSideButton.tsx), on a narrower one, and neither while
 * a page needs the full width (calendar-side-store.ts). What it draws loads on first showing.
 */
import { lazy, Suspense, useEffect } from 'react';
import { deviceSidePrefs } from './side-prefs';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { setPutAway, setSheetOpen, useCalendarSide, type CalendarSideState } from './calendar-side-store';
import { SIDE_COLUMN_MIN_PX, sideShown, type SideShown } from './side-layout';
import { useMinWidth } from '@/hooks/use-min-width';
import { LoadingNote } from '../LoadingNote';

/** The column's and the sheet's own boxes, which the harness draws the column in too (scenarios-calendar-chat.jsx). */
export const SIDE_COLUMN_CLASS: string = 'flex h-full w-[400px] shrink-0 flex-col overflow-y-auto overflow-x-hidden border-l border-border/40 bg-muted/20 pt-[calc(3.5rem+var(--offline-banner-height,0px))]';
export const SIDE_SHEET_CLASS: string = 'w-full max-w-full overflow-y-auto overflow-x-hidden p-0 pt-[48px] sm:max-w-[480px]';

const CalendarSide: React.LazyExoticComponent<typeof import('./CalendarSide').default> = lazy(() => import('./CalendarSide'));

export function CalendarSideHost(): JSX.Element | null {
  const { state: ws } = useWorkspace();
  const me: string | null = ws.currentUser?.username ?? null;
  const side: CalendarSideState = useCalendarSide();
  useEffect(() => {
    let live: boolean = true;
    deviceSidePrefs().readPutAway().then((held: boolean | null): void => { if (live && held !== null) setPutAway(held); },
      (e: unknown): void => console.error('[calendar] whether the Calendar column was put away could not be read; it is shown', e));
    return (): void => { live = false; };
  }, []);
  const shown: SideShown = sideShown(useMinWidth(SIDE_COLUMN_MIN_PX), side.putAway, side.fullWidthPages);
  if (me === null || shown === 'none') return null;
  const body: JSX.Element = <Suspense fallback={<LoadingNote text="Loading the Calendar…" at="inline" />}><CalendarSide me={me} /></Suspense>;
  if (shown === 'column') {
    return (
      <aside aria-label="Calendar" data-testid="calendar-side" className={SIDE_COLUMN_CLASS}>
        {body}
      </aside>
    );
  }
  return (
    <Sheet open={side.sheetOpen} onOpenChange={setSheetOpen}>
      <SheetContent side="right" data-testid="calendar-side-sheet" className={SIDE_SHEET_CLASS}>
        <SheetTitle className="sr-only">Calendar</SheetTitle>
        {side.sheetOpen && body}
      </SheetContent>
    </Sheet>
  );
}
