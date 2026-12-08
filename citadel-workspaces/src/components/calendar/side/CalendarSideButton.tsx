/**
 * The top bar's Calendar button (CalendarSideHost.tsx): on a wide screen it puts the Calendar's
 * column away and brings it back, remembered on this device (side-prefs.ts); narrower, it opens the Calendar over the page. Absent while a
 * page needs the full width, where the column is not shown either.
 */
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { setPutAway, setSheetOpen, useCalendarSide, type CalendarSideState } from './calendar-side-store';
import { SIDE_COLUMN_MIN_PX } from './side-layout';
import { useMinWidth } from '@/hooks/use-min-width';
import { deviceSidePrefs, type SidePrefs } from './side-prefs';

const PREFS: SidePrefs = deviceSidePrefs();

function putAway(next: boolean): void {
  setPutAway(next);
  PREFS.writePutAway(next).then(undefined, (e: unknown): void => console.error('[calendar] where the Calendar column was put could not be kept on this device', e));
}

export function CalendarSideButton(): JSX.Element | null {
  const side: CalendarSideState = useCalendarSide();
  const wide: boolean = useMinWidth(SIDE_COLUMN_MIN_PX);
  if (side.fullWidthPages > 0) return null;
  // On a wide screen a toggle named for what it shows; narrower, a button that opens it.
  const label: string = wide ? 'Calendar' : 'Open the Calendar';
  return (
    <Button
      variant="ghost" size="icon" data-testid="calendar-side-button"
      className="h-[44px] w-[44px] shrink-0 text-foreground hover:bg-primary-accent/15"
      aria-label={label} title={label}
      {...(wide ? { 'aria-pressed': !side.putAway } : { 'aria-expanded': side.sheetOpen })}
      onClick={(): void => (wide ? putAway(!side.putAway) : setSheetOpen(true))}
    >
      <CalendarDays className="h-5 w-5" aria-hidden="true" />
    </Button>
  );
}
