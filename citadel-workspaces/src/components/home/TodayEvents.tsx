/**
 * Today's events for Home's catch-up strip, read through the workspace's Calendar as its tab reads
 * them (WithCalendar, use-calendar-sources): the workspace's own events, the reader's, and what
 * its spaces show here. Draws nothing; it reports the list, and reports none while the Calendar
 * does not reach this person. Loaded after first paint (TodayEventsLoader), with the Calendar's core.
 */
import { useEffect, useMemo, useReducer } from 'react';
import { WithCalendar, type CalendarReach } from '@/components/calendar/background/WithCalendar';
import { useCalendarSettings, type SettingsState } from '@/components/calendar/use-calendar-settings';
import { useMinuteClock } from '@/components/calendar/use-minute-clock';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import type { CivilDateTime } from '@/lib/calendar/generated/CivilDateTime';
import { dateKey } from '@/lib/calendar/grid-keyboard';
import { place } from '@/lib/calendar/placement';
import type { CalendarPorts } from '@/lib/calendar/ports';
import { calendarReducer, initialCalendar, type CalendarState } from '@/lib/calendar/store';
import { useCalendarSources } from '@/lib/calendar/use-calendar-sources';
import { displayZoneOf } from '@/lib/calendar/zones';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { TodayEvent } from '@/lib/home/catch-up';
import { todayEvents } from '@/lib/home/today-events';
import type { Chip } from '@/lib/calendar/placement';

export interface TodayEventsProps {
  /** Who is reading: whose own events show their titles. */
  readonly me: string;
  readonly onEvents: (events: readonly TodayEvent[]) => void;
}

function Reading({ ports, engine, me, onEvents }: TodayEventsProps & { ports: CalendarPorts; engine: CalendarEngine }): null {
  const settings: SettingsState = useCalendarSettings(ports);
  const deviceZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone: string = settings.kind === 'ready' ? displayZoneOf(settings.settings.displayZone, deviceZone) : deviceZone;
  const now: CivilDateTime = useMinuteClock(engine, zone, ports.clock);
  const [state, dispatch] = useReducer(calendarReducer, undefined, (): CalendarState => initialCalendar('agenda', now.date));
  useCalendarSources(ports, engine, WORKSPACE_ROOT_ID, 'page', dispatch);
  const events: TodayEvent[] = useMemo((): TodayEvent[] => {
    const chips: Chip[] = place(state.entries.values(), [now.date], zone, me, engine).days.get(dateKey(now.date)) ?? [];
    return todayEvents(chips, zone, engine.instantOf(zone, now), WORKSPACE_ROOT_ID);
  }, [state.entries, now, zone, me, engine]);
  useEffect((): void => onEvents(events), [events, onEvents]);
  return null;
}

export default function TodayEvents({ me, onEvents }: TodayEventsProps): JSX.Element {
  // Nothing is listed once the Calendar stops reaching this person, or this leaves the screen.
  useEffect(() => (): void => onEvents([]), [onEvents]);
  return (
    <WithCalendar me={me} purpose="home">
      {(reach: CalendarReach) => (reach.kind === 'ready' ? <Reading ports={reach.ports} engine={reach.engine} me={me} onEvents={onEvents} /> : null)}
    </WithCalendar>
  );
}
