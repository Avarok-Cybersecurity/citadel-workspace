/**
 * The guide's plain choices made exact: the event each path makes, the free times a meeting is
 * offered, and the week "See my week" opens on.
 */
import { describe, expect, it } from 'vitest';
import { addDraft, findDays, freeStarts, meetingDraft, weekFocus, type DayMath } from '../guide/guide-actions';
import type { CivilDate } from '../generated/CivilDate';
import type { Chip } from '../placement';
import type { EventDraft } from '../event-draft';

const TODAY: CivilDate = { y: 2024, m: 7, d: 16 };
const math: DayMath = { addDays: (d: CivilDate, n: number): CivilDate => ({ ...d, d: d.d + n }) };
const week = (d: CivilDate): CivilDate[] => Array.from({ length: 7 }, (_: unknown, i: number) => ({ y: d.y, m: d.m, d: d.d - ((d.d - 15) % 7) + i }));
const busy = (from: number, to: number, cancelled: boolean = false): Chip => ({
  id: `${from}`, entryKey: `${from}`, title: 'x', span: { kind: 'timed', startMs: 0n, endMs: 0n, fromMinute: from, toMinute: to, beganEarlier: false, endsLater: false },
  origin: 'own', fromNode: null, linked: true, cancelled, zone: 'UTC',
});

describe('adding an event', () => {
  it('makes a morning hour today, posted on the page for everyone', () => {
    const d: EventDraft = addDraft({ 'add.title': 'Dentist', 'add.day': 'today', 'add.time': 'morning', 'add.length': '60', 'add.who': 'everyone' }, TODAY, math, true);
    expect(d).toMatchObject({ title: 'Dentist', date: TODAY, allDay: false, start: '09:00', end: '10:00', visibility: 'public', destination: 'authored' });
  });

  it('keeps it private for "Just me", and always on the member\'s own calendar', () => {
    expect(addDraft({ 'add.title': 'Gym', 'add.day': 'tomorrow', 'add.time': 'evening', 'add.length': '120', 'add.who': 'me' }, TODAY, math, true)).toMatchObject({ visibility: 'private', date: { d: 17 }, start: '18:00', end: '20:00' });
    expect(addDraft({ 'add.title': 'Gym', 'add.day': 'today', 'add.time': 'afternoon', 'add.length': '30' }, TODAY, math, false)).toMatchObject({ visibility: 'private', start: '14:00', end: '14:30' });
  });

  it('takes a picked day and time, and an all-day event has no clock', () => {
    expect(addDraft({ 'add.title': 'Call', 'add.day': 'pick', 'add.date': '2024-08-02', 'add.time': 'pick', 'add.clock': '13:45', 'add.length': '30', 'add.who': 'me' }, TODAY, math, true)).toMatchObject({ date: { y: 2024, m: 8, d: 2 }, start: '13:45', end: '14:15' });
    expect(addDraft({ 'add.title': 'Trip', 'add.day': 'today', 'add.time': 'all_day', 'add.who': 'me' }, TODAY, math, true)).toMatchObject({ allDay: true });
  });

  it('never runs past midnight, and refuses to finish without an answer', () => {
    expect(addDraft({ 'add.title': 'Late', 'add.day': 'today', 'add.time': 'pick', 'add.clock': '23:30', 'add.length': '120', 'add.who': 'me' }, TODAY, math, true).end).toBe('24:00');
    expect(() => addDraft({ 'add.title': 'X', 'add.day': 'today', 'add.who': 'me' }, TODAY, math, true)).toThrow(/without an answer for add.time/);
  });
});

describe('finding a time', () => {
  it('offers working-day starts that overlap nothing, at most four; control: an empty day offers from nine', () => {
    expect(freeStarts([], 60, 0)).toEqual([540, 570, 600, 630]);
    expect(freeStarts([busy(540, 660)], 60, 0)).toEqual([660, 690, 720, 750]);
    expect(freeStarts([busy(540, 660, true)], 60, 0)).toEqual([540, 570, 600, 630]);
  });

  it('offers nothing earlier than now, and nothing that would run past the working day', () => {
    expect(freeStarts([], 60, 16 * 60 + 1)).toEqual([990, 1020]);
    expect(freeStarts([], 120, 17 * 60)).toEqual([]);
  });

  it('looks from today in this week, or at all of next week', () => {
    expect(findDays('this', TODAY, week, math).map((d: CivilDate) => d.d)).toEqual([16, 17, 18, 19, 20, 21]);
    expect(findDays('next', TODAY, week, math).map((d: CivilDate) => d.d)).toEqual([22, 23, 24, 25, 26, 27, 28]);
  });

  it('makes the meeting with the people asked', () => {
    expect(meetingDraft(['bob', 'carol'], TODAY, 600, 30)).toMatchObject({ title: 'Meeting with bob, carol', start: '10:00', end: '10:30', visibility: 'public' });
  });
});

it('opens this week on today, and next week a week on', () => {
  expect(weekFocus('this', TODAY, math)).toEqual(TODAY);
  expect(weekFocus('next', TODAY, math)).toEqual({ y: 2024, m: 7, d: 23 });
});
