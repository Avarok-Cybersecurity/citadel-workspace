/**
 * An event that crosses midnight is listed on each day it touches. On the day it began it shows its
 * start; on a later day it said its start again ("11:00 PM" above a 2:00 PM event, which read as
 * a list out of order). A later day says when it ends there, "Until 2:00 AM", or "All day" when it
 * runs through the whole of it. The accessible name keeps the whole span and says it continues.
 *
 * Real: placement over the real engine, and the words built from its chips.
 */
import { describe, expect, it } from 'vitest';
import type { CivilDate } from '../generated/CivilDate';
import { place, type Chip, type GridPlacement } from '../placement';
import { chipLabel, chipWords } from '../chip-label';
import { realEngine } from './engine-rig';
import { JULY_WEEK, lateRelease, own, standup, VIEWER } from './placement-fixture';
import { event, utc } from './event-fixture';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import type { CalendarEntry } from '@/lib/calendar/store';

const ZONE: string = 'America/New_York';
const engine: CalendarEngine = realEngine();
const week: CivilDate[] = engine.weekOf({ y: 2024, m: 7, d: 15 });
const name = (id: string): string => id;
const chipOn = (p: GridPlacement, day: string, key: string): Chip => {
  const chip: Chip | undefined = (p.days.get(day) ?? []).find((c: Chip): boolean => c.entryKey === key);
  if (chip === undefined) throw new Error(`${key} is not on ${day}`);
  return chip;
};

describe('an event that crosses midnight', () => {
  const p: GridPlacement = place(JULY_WEEK, week, ZONE, VIEWER, engine);

  it('shows its start on the day it begins', () => {
    expect(chipWords(chipOn(p, '2024-07-15', lateRelease.key), ZONE, name).time).toBe('11:00 PM');
  });

  it('says when it ends on the day after, not its start again', () => {
    const tail: Chip = chipOn(p, '2024-07-16', lateRelease.key);
    expect(chipWords(tail, ZONE, name).time).toBe('Until 2:00 AM');
    expect(chipLabel(tail, ZONE, name)).toBe('Release night, continues until 2:00 AM EDT');
  });

  it('leaves an event within one day as it was', () => {
    const chip: Chip = chipOn(p, '2024-07-15', standup.key);
    expect(chipWords(chip, ZONE, name).time).toBe('9:00 AM');
    expect(chipLabel(chip, ZONE, name)).toBe('Standup, 9:00 AM to 9:30 AM EDT');
  });

  it('reads "All day" on a day it runs right through, and an event from midnight still shows its start', () => {
    const long: CalendarEntry = own('cal/event/long', event({ id: 'long', title: 'Migration', when: { once: { start_ms: utc('2024-07-15T20:00:00Z'), end_ms: utc('2024-07-17T15:00:00Z') } } }));
    const midnight: CalendarEntry = own('cal/event/mid', event({ id: 'mid', title: 'Cutover', when: { once: { start_ms: utc('2024-07-16T04:00:00Z'), end_ms: utc('2024-07-16T05:00:00Z') } } }));
    const q: GridPlacement = place([long, midnight], week, ZONE, VIEWER, engine);
    expect(chipWords(chipOn(q, '2024-07-15', long.key), ZONE, name).time).toBe('4:00 PM');
    expect(chipWords(chipOn(q, '2024-07-16', long.key), ZONE, name).time).toBe('All day');
    expect(chipWords(chipOn(q, '2024-07-17', long.key), ZONE, name).time).toBe('Until 11:00 AM');
    expect(chipWords(chipOn(q, '2024-07-16', midnight.key), ZONE, name).time).toBe('12:00 AM');
  });
});
