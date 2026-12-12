/**
 * Home lists today's events from the Calendar's own placement of them: what has not ended yet, in
 * the reader's zone, each under the space whose Calendar holds it.
 */
import { describe, expect, it } from 'vitest';
import type { Chip } from '@/lib/calendar/placement';
import { todayEvents } from '../today-events';
import type { TodayEvent } from '../catch-up';

const HOUR: bigint = 3_600_000n;
const chip = (id: string, title: string | null, hour: number | null, more: Partial<Chip> = {}): Chip => ({
  id, entryKey: id, title, origin: 'own', fromNode: null, linked: false, cancelled: false, zone: 'UTC',
  span: hour === null ? { kind: 'all_day' } : { kind: 'timed', startMs: BigInt(hour) * HOUR, endMs: BigInt(hour + 1) * HOUR, fromMinute: hour * 60, toMinute: hour * 60 + 60, beganEarlier: false, endsLater: false },
  ...more,
});

describe("today's events on Home", () => {
  it('leaves out what has already ended and keeps what is under way', () => {
    const events: TodayEvent[] = todayEvents([chip('a', 'Standup', 9), chip('b', 'Review', 13), chip('c', 'Critique', 16), chip('d', 'Offsite', null)], 'UTC', 13n * HOUR + 60_000n, 'root');
    expect(events.map((e: TodayEvent) => e.title)).toEqual(['Review', 'Critique', 'Offsite']);
  });

  it('names the space an event was pulled up from, and the workspace for its own', () => {
    const events: TodayEvent[] = todayEvents([chip('a', 'Own', 14), chip('b', 'Theirs', 15, { origin: 'up_pulled', fromNode: 'rel' })], 'UTC', 0n, 'root');
    expect(events.map((e: TodayEvent) => e.nodeId)).toEqual(['root', 'rel']);
  });

  it('writes the start in the reader zone and says "All day" for a day-long one', () => {
    const [timed, allDay]: TodayEvent[] = todayEvents([chip('a', 'Check', 14), chip('b', 'Offsite', null)], 'UTC', 0n, 'root');
    expect(timed.time).toMatch(/^(2:00\sPM|14:00)$/);
    expect(timed.startMs).toBe(14n * HOUR);
    expect(allDay).toMatchObject({ time: 'All day', startMs: null });
  });
});
