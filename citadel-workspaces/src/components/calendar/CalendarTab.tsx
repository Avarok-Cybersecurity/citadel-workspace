/**
 * The Calendar as a node's tab (design §3.9): the toolbar, what could not be shown, and the view
 * the store names, every day and time derived from the core through the engine. A day opened from
 * the grid is the Day view on it, with a way back (use-opened-day.ts). It reads no port and no clock: the mount hands it the store, the engine, the member and node zones, and today.
 */
import { useCallback, useMemo, type ReactNode } from 'react';
import type { GuideTask } from '@/lib/calendar/guide/guide-flow';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { formatDayLong, formatDayShort, formatMonth, zoneAbbreviation } from '@/lib/calendar/format';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { CivilDateTime } from '@/lib/calendar/generated/CivilDateTime';
import { place, type Chip, type GridPlacement } from '@/lib/calendar/placement';
import type { CalendarAction, CalendarEntry, CalendarState, CalendarView } from '@/lib/calendar/store';
import type { Tint } from '@/lib/calendar/sources/calendar-sources';
import { AgendaView } from './AgendaView';
import { CalendarNotices } from './CalendarNotices';
import { CalendarToolbar } from './CalendarToolbar';
import { MonthView } from './MonthView';
import { HOURS } from './TimeRuler';
import { WeekView } from './WeekView';
import type { OpenChip, CreateAt } from '@/lib/calendar/grid-actions';
import { useOpenedDay, type OpenedDay } from './use-opened-day';

export interface CalendarTabProps {
  state: CalendarState;
  /** What to show (sources/aggregate.ts): the context's events, or every calendar left on. */
  entries: ReadonlyMap<string, CalendarEntry>;
  /** The colour of the calendar an entry comes from, by its key. */
  tintOf: (entryKey: string) => Tint;
  dispatch: (action: CalendarAction) => void;
  engine: CalendarEngine;
  /** The member reading: whose busy-only events show their titles. */
  viewer: string;
  /** The member's display zone (design §3.4), already chosen. */
  displayZone: string;
  /** `zone` null: neither the node, its ancestors nor the workspace names one, and the pane says so. */
  node: { id: string; name: string; zone: string | null };
  nodeName: (id: string) => string;
  /** The current day and minute on the display zone's clock. */
  now: CivilDateTime;
  onOpenChip: OpenChip;
  /** Null while no event can be made here (no editor yet, or no right to post). */
  onCreate: CreateAt | null;
  /** Starts one of the guide's tasks, from the New button's menu. */
  onGuide: (task: GuideTask) => void;
  /** The switch between this place's events and everything, drawn in the toolbar. */
  showing: ReactNode;
  /** The calendars of the everything view, each shown or hidden, under the toolbar; null in the other view. */
  sources: ReactNode;
}

function daysFor(view: CalendarView, cursor: CivilDate, engine: CalendarEngine): CivilDate[] {
  if (view === 'week') return engine.weekOf(cursor);
  if (view === 'day') return [cursor];
  const grid: CivilDate[] = engine.monthGrid(cursor.y, cursor.m);
  return view === 'agenda' ? grid.filter((d: CivilDate) => d.m === cursor.m) : grid;
}

function headingFor(view: CalendarView, cursor: CivilDate, days: CivilDate[]): string {
  if (view === 'week') return `Week of ${formatDayShort(days[0] as CivilDate)}`;
  if (view === 'day') return formatDayLong(cursor);
  return formatMonth(cursor);
}

export function CalendarTab({ state, entries, tintOf, dispatch, engine, viewer, displayZone, node, nodeName, now, onOpenChip, onCreate, onGuide, showing, sources }: CalendarTabProps): JSX.Element {
  const { view, cursor } = state;
  const today: CivilDate = now.date;
  const days: CivilDate[] = useMemo(() => daysFor(view, cursor, engine), [view, cursor, engine]);
  const placement: GridPlacement = useMemo(() => place(entries.values(), days, displayZone, viewer, engine), [entries, days, displayZone, viewer, engine]);
  const nodeRuler: { zone: string; hourStarts: bigint[]; } | null = useMemo(() => {
    if (node.zone === null || node.zone === displayZone || (view !== 'week' && view !== 'day')) return null;
    const first: CivilDate = days[0] as CivilDate;
    return { zone: node.zone, hourStarts: HOURS.map((h: number): bigint => engine.instantOf(displayZone, { date: first, minute: h * 60 })) };
  }, [node.zone, displayZone, view, days, engine]);

  const onFocus: (date: CivilDate) => void = useCallback((date: CivilDate): void => dispatch({ type: 'focus', date }), [dispatch]);
  const opened: OpenedDay = useOpenedDay(view, cursor, dispatch);
  const openDay: (date: CivilDate) => void = opened.open;
  const onView = (next: CalendarView): void => {
    opened.forget();
    dispatch({ type: 'view', view: next });
  };
  const onStep = (direction: 1 | -1): void => {
    const date: CivilDate = view === 'week' ? engine.addDays(cursor, 7 * direction) : view === 'day' ? engine.addDays(cursor, direction) : engine.addMonths(cursor, direction);
    dispatch({ type: 'focus', date });
  };

  const chipTint: (chip: Chip) => Tint = useCallback((chip: Chip): Tint => tintOf(chip.entryKey), [tintOf]);
  const shared: { cursor: CivilDate; today: CivilDate; placement: GridPlacement; displayZone: string; nodeName: (id: string) => string; nav: CalendarEngine; onOpenChip: OpenChip; tintOf: (chip: Chip) => Tint; onFocus: (date: CivilDate) => void; onOpenDay: (date: CivilDate) => void; onCreate: CreateAt | null; onMore: (date: CivilDate) => void; } = { cursor, today, placement, displayZone, nodeName, nav: engine, onOpenChip, tintOf: chipTint, onFocus, onOpenDay: openDay, onCreate, onMore: openDay };
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="calendar-tab">
      <CalendarToolbar
        view={view}
        heading={headingFor(view, cursor, days)}
        context={`${node.name} · ${node.zone === null ? 'no time zone set' : zoneAbbreviation(node.zone, placement.fromMs)}`}
        onToday={(): void => onFocus(today)}
        onStep={onStep}
        onView={onView}
        onNew={onCreate === null ? null : (): void => onCreate(cursor, null)}
        onGuide={onGuide}
        showing={showing}
        back={opened.from === null || view !== 'day' ? null : { label: `Back to ${headingFor(opened.from.view, opened.from.cursor, daysFor(opened.from.view, opened.from.cursor, engine))}`, go: opened.back }}
      />
      {sources}
      <CalendarNotices loads={state.loads} placement={placement} />
      {view === 'month' && <MonthView {...shared} days={days} />}
      {(view === 'week' || view === 'day') && <WeekView {...shared} view={view} days={days} now={now} nodeRuler={nodeRuler} />}
      {view === 'agenda' && <AgendaView {...shared} days={days} />}
    </div>
  );
}
