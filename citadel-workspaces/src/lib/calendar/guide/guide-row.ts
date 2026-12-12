/**
 * Whether the guide's row of squares stands above the calendar: only while the calendar holds
 * nothing, and only once that is known. A calendar in use starts higher; the guide's tasks are then
 * rows of the New button's menu (CalendarToolbar.tsx), where they are at any time. Not while a
 * source is still being read, so the row is never drawn and then taken away.
 */
import type { CalendarState, LoadState } from '../store';

export function showsGuideRow({ entries, loads }: Pick<CalendarState, 'entries' | 'loads'>): boolean {
  if (entries.size > 0 || loads.size === 0) return false;
  return [...loads.values()].every((load: LoadState): boolean => load.kind !== 'loading');
}
