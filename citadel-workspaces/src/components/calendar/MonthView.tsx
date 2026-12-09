/**
 * Month (design §3.9): whole weeks, Monday first. On a desktop each day lists its first events and
 * "+N more", which opens the day in Agenda (never a hover popover); on a phone a day shows dots,
 * and a tap opens it. The grid is one tab stop with the keys of design §3.10.
 */
import { cn } from '@/lib/utils';
import { dateKey, sameDate, type GridNav } from '@/lib/calendar/grid-keyboard';
import { formatDayLong, formatWeekday } from '@/lib/calendar/format';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { Chip, GridPlacement } from '@/lib/calendar/placement';
import type { Tint } from '@/lib/calendar/sources/calendar-sources';
import { EventChip } from './EventChip';
import { NewEventMenu } from './NewEventMenu';
import { TINT_DOT } from './tints';
import { useRovingGrid, type GridHandlers } from './use-roving-grid';
import type { DayCell, RovingGrid } from '@/components/calendar/use-roving-grid';
import type { OpenChip } from '@/lib/calendar/grid-actions';

/** Chips a desktop day lists before "+N more". */
const SHOWN_PER_DAY: number = 3;
const DOTS_PER_DAY: number = 3;

interface MonthViewProps extends GridHandlers {
  days: CivilDate[];
  cursor: CivilDate;
  today: CivilDate;
  placement: GridPlacement;
  displayZone: string;
  nodeName: (id: string) => string;
  nav: GridNav;
  onOpenChip: OpenChip;
  /** The colour of the calendar a chip comes from. */
  tintOf: (chip: Chip) => Tint;
  /** "+N more": the day in Agenda. */
  onMore: (date: CivilDate) => void;
}

const counted = (n: number): string => (n === 0 ? 'no events' : n === 1 ? '1 event' : `${n} events`);

function weeksOf(days: CivilDate[]): CivilDate[][] {
  const weeks: CivilDate[][] = [];
  for (let i: number = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

export function MonthView(props: MonthViewProps): JSX.Element {
  const { days, cursor, today, placement, displayZone, nodeName, nav, onOpenChip, tintOf, onMore } = props;
  const grid: RovingGrid = useRovingGrid(cursor, 'month', nav, props);
  const firstWeek: CivilDate[] = days.slice(0, 7);
  return (
    <div
      ref={grid.gridRef}
      role="grid"
      aria-label="Month"
      data-testid="calendar-month-grid"
      className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card"
    >
      <div role="row" className="grid grid-cols-7 border-b border-border/60 bg-muted/30">
        {firstWeek.map((day: CivilDate) => (
          <div key={dateKey(day)} role="columnheader" className="px-1 py-2 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground sm:px-2 sm:text-left">
            {formatWeekday(day)}
          </div>
        ))}
      </div>
      {weeksOf(days).map((week: CivilDate[]) => (
        <div key={dateKey(week[0] as CivilDate)} role="row" className="grid grid-cols-7 border-b border-border/50 last:border-b-0">
          {week.map((day: CivilDate) => {
            const chips: Chip[] = placement.days.get(dateKey(day)) ?? [];
            const outside: boolean = day.m !== cursor.m;
            const isToday: boolean = sameDate(day, today);
            const hidden: number = Math.max(0, chips.length - SHOWN_PER_DAY);
            const cell: DayCell = grid.cell(day);
            return (
              <NewEventMenu key={cell.key} date={day} timed={false} onCreate={props.onCreate}>
                <div
                  role="gridcell"
                  tabIndex={cell.tabIndex}
                  data-date={cell.key}
                  aria-selected={cell.selected}
                  onFocus={cell.onFocus}
                  onKeyDown={cell.onKeyDown}
                  onClick={(): void => props.onOpenDay(day)}
                  aria-label={`${formatDayLong(day)}, ${counted(chips.length)}`}
                  aria-current={isToday ? 'date' : undefined}
                  data-testid="calendar-day-cell"
                  className={cn(
                    'flex min-h-[64px] min-w-0 cursor-pointer flex-col gap-1 border-r border-border/50 p-1 transition-colors duration-150 last:border-r-0 hover:bg-muted/40 sm:min-h-[108px] sm:p-1.5',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    outside && 'bg-muted/30 text-muted-foreground',
                    sameDate(day, cursor) && 'bg-accent/60',
                    isToday && 'bg-primary/5 shadow-[inset_0_0_0_2px_hsl(var(--primary))] dark:bg-primary/10',
                  )}
                >
                  <span className="flex items-center justify-center gap-1 sm:justify-start">
                    <span
                      className={cn(
                        'flex h-[26px] min-w-[26px] items-center justify-center rounded-full px-1 text-sm tabular-nums',
                        isToday && 'bg-primary font-semibold text-primary-foreground shadow-sm',
                      )}
                    >
                      {day.d}
                    </span>
                    {isToday && <span className="hidden rounded-full bg-primary px-[6px] text-xs font-semibold leading-[18px] text-primary-foreground sm:inline" data-testid="calendar-today-label">Today</span>}
                  </span>
                  <span className="flex justify-center gap-1 sm:hidden" aria-hidden="true" data-testid="calendar-day-dots">
                    {chips.slice(0, DOTS_PER_DAY).map((chip: Chip) => (
                      <span key={chip.id} className={cn('h-2 w-2 rounded-full', TINT_DOT[tintOf(chip)])} />
                    ))}
                  </span>
                  <span className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                    {chips.slice(0, SHOWN_PER_DAY).map((chip: Chip) => (
                      <EventChip key={chip.id} chip={chip} displayZone={displayZone} nodeName={nodeName} density="cell" tint={tintOf(chip)} inGrid onOpen={onOpenChip} />
                    ))}
                    {hidden > 0 && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={(e: React.MouseEvent): void => {
                          e.stopPropagation();
                          onMore(day);
                        }}
                        className="rounded-sm px-1 text-left text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        +{hidden} more
                      </button>
                    )}
                  </span>
                </div>
              </NewEventMenu>
            );
          })}
        </div>
      ))}
    </div>
  );
}
