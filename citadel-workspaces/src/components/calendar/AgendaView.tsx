/**
 * Agenda (design §3.9; the phone's first view): a month's events grouped by day, each a row that
 * prints its time, zone, title and where it comes from in text. The focused day is scrolled to,
 * and its first event takes focus when the member arrived here from a day in a grid.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { CalendarDays } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { dateKey, sameDate } from '@/lib/calendar/grid-keyboard';
import { formatDayLong, formatMonth } from '@/lib/calendar/format';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { Chip, GridPlacement } from '@/lib/calendar/placement';
import type { Tint } from '@/lib/calendar/sources/calendar-sources';
import { EventChip } from './EventChip';
import type { OpenChip, CreateAt } from '@/lib/calendar/grid-actions';

interface AgendaViewProps {
  days: CivilDate[];
  cursor: CivilDate;
  today: CivilDate;
  placement: GridPlacement;
  displayZone: string;
  nodeName: (id: string) => string;
  onOpenChip: OpenChip;
  tintOf: (chip: Chip) => Tint;
  /** Null while no event can be made here: the empty state then offers nothing to press. */
  onCreate: CreateAt | null;
}

export function AgendaView({ days, cursor, today, placement, displayZone, nodeName, onOpenChip, tintOf, onCreate }: AgendaViewProps): JSX.Element {
  const list: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const busy: CivilDate[] = days.filter((day: CivilDate) => (placement.days.get(dateKey(day)) ?? []).length > 0);
  const cursorKey: string = dateKey(cursor);

  useEffect((): void => {
    const section: HTMLElement | null | undefined = list.current?.querySelector<HTMLElement>(`[data-agenda-day="${cursorKey}"]`);
    section?.scrollIntoView({ block: 'start' });
  }, [cursorKey]);

  if (busy.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={`Nothing scheduled in ${formatMonth(cursor)}`}
        description="Events posted on this page, and events from the pages above it, appear here."
        {...(onCreate === null ? {} : { action: { label: 'New event', onClick: (): void => onCreate(cursor, null) } })}
      />
    );
  }
  return (
    <div ref={list} className="mx-auto flex w-full min-w-0 max-w-[680px] flex-col gap-4" data-testid="calendar-agenda-view">
      {busy.map((day: CivilDate) => (
        <section key={dateKey(day)} data-agenda-day={dateKey(day)} aria-label={formatDayLong(day)} className="flex min-w-0 flex-col gap-1">
          {/* The heading is a piece of the sheet's own tinted surface (material.css, "over"), rounded like the
              rows under it, so it belongs there at rest and while it sticks; plain white, it was a strip across the tint. */}
          <h3 data-surface="over" data-testid="calendar-agenda-day-heading" className="sticky top-0 z-10 -mx-2 flex min-h-[32px] items-center gap-2 rounded-md bg-background px-2 py-1 text-sm font-semibold">
            {formatDayLong(day)}
            {sameDate(day, today) && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground shadow-sm">Today</span>}
          </h3>
          <ul className="flex min-w-0 flex-col gap-1">
            {(placement.days.get(dateKey(day)) ?? []).map((chip: Chip) => (
              <li key={chip.id} className="min-w-0">
                <EventChip chip={chip} displayZone={displayZone} nodeName={nodeName} density="row" tint={tintOf(chip)} inGrid={false} onOpen={onOpenChip} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
