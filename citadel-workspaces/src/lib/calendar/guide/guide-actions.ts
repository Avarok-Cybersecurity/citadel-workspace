/**
 * What the guide's answers do (guide-flow.ts): the event a finished "Add an event" or "Find a time
 * with people" makes, the free times offered for a meeting, and the week "See my week" opens on.
 * Plain choices become exact values here, once: "Morning" is 9:00, "An hour" is 60 minutes. Pure:
 * the day, the calendar arithmetic and what is already on the calendar are inputs.
 */
import type { EventDraft } from '../event-draft';
import type { CivilDate } from '../generated/CivilDate';
import type { Chip } from '../placement';
import type { Answers } from './guide-flow';

/** The start each part of the day stands for, in minutes after midnight. */
export const PART_OF_DAY: Readonly<Record<'morning' | 'afternoon' | 'evening', number>> = { morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60 };
/** The lengths offered, in minutes. */
export const LENGTHS: readonly number[] = [30, 60, 120];
/** The part of a day a meeting is looked for in, and how far apart its offered starts are. */
export const WORKING_DAY: Readonly<{ from: number; to: number; step: number }> = { from: 9 * 60, to: 18 * 60, step: 30 };
/** The most free times one page offers. */
export const MAX_FREE_TIMES: number = 4;

export interface DayMath {
  readonly addDays: (date: CivilDate, days: number) => CivilDate;
}

const pad = (n: number): string => String(n).padStart(2, '0');
export const clockOf = (minute: number): string => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

function text(answers: Answers, page: keyof Answers): string {
  const a: unknown = answers[page];
  if (typeof a !== 'string') throw new Error(`the guide reached its end without an answer for ${page}`);
  return a;
}

export function parseDate(value: string): CivilDate {
  const m: RegExpExecArray | null = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m === null) throw new Error(`not a date: ${value}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function parseClockAnswer(value: string): number {
  const m: RegExpExecArray | null = /^(\d{2}):(\d{2})$/.exec(value);
  if (m === null) throw new Error(`not a time: ${value}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function dayOf(answers: Answers, today: CivilDate, math: DayMath): CivilDate {
  const day: string = text(answers, 'add.day');
  if (day === 'today') return today;
  if (day === 'tomorrow') return math.addDays(today, 1);
  return parseDate(text(answers, 'add.date'));
}

function startOf(answers: Answers): number | null {
  const time: string = text(answers, 'add.time');
  if (time === 'all_day') return null;
  if (time === 'pick') return parseClockAnswer(text(answers, 'add.clock'));
  if (time === 'morning' || time === 'afternoon' || time === 'evening') return PART_OF_DAY[time];
  throw new Error(`not a part of the day: ${time}`);
}

/** A timed draft from `start` for `length` minutes, ending at midnight at the latest. */
function timed(base: Omit<EventDraft, 'allDay' | 'start' | 'end'>, start: number, length: number): EventDraft {
  return { ...base, allDay: false, start: clockOf(start), end: clockOf(Math.min(start + length, 24 * 60)) };
}

/**
 * The event "Add an event" makes. `shared` false is the member's own calendar, where it is always
 * private; otherwise "Just me" keeps it private and "Everyone here" posts it on the page.
 */
export function addDraft(answers: Answers, today: CivilDate, math: DayMath, shared: boolean): EventDraft {
  const mine: boolean = !shared || text(answers, 'add.who') === 'me';
  const base: Omit<EventDraft, 'allDay' | 'start' | 'end'> = {
    title: text(answers, 'add.title'), notes: '', date: dayOf(answers, today, math), location: { kind: 'in_app' },
    visibility: mine ? 'private' : 'public', destination: 'authored', down: false, upTo: null, reminders: [],
  };
  const start: number | null = startOf(answers);
  if (start === null) return { ...base, allDay: true, start: '', end: '' };
  return timed(base, start, Number(text(answers, 'add.length')));
}

/** The days "this week" or "next week" looks for a meeting on: from today, or the whole next week. */
export function findDays(which: string, today: CivilDate, week: (date: CivilDate) => CivilDate[], math: DayMath): CivilDate[] {
  if (which === 'next') return week(math.addDays(today, 7));
  const key = (d: CivilDate): number => d.y * 10_000 + d.m * 100 + d.d;
  return week(today).filter((d: CivilDate) => key(d) >= key(today));
}

/**
 * The starts in a working day, `step` apart, at which `length` minutes overlap nothing already on
 * the calendar that day, at most `MAX_FREE_TIMES`, and none before `earliest` (now, on today).
 */
export function freeStarts(chips: readonly Chip[], length: number, earliest: number): number[] {
  const busy: { from: number; to: number }[] = chips.flatMap((c: Chip) => (c.cancelled ? [] : c.span.kind === 'all_day' ? [] : [{ from: c.span.fromMinute, to: c.span.toMinute }]));
  const starts: number[] = [];
  for (let s: number = WORKING_DAY.from; s + length <= WORKING_DAY.to && starts.length < MAX_FREE_TIMES; s += WORKING_DAY.step) {
    if (s < earliest) continue;
    if (busy.every((b: { from: number; to: number }) => s + length <= b.from || s >= b.to)) starts.push(s);
  }
  return starts;
}

/** The meeting "Find a time with people" makes: on its page, with the people asked. */
export function meetingDraft(people: readonly string[], date: CivilDate, start: number, length: number): EventDraft {
  const base: Omit<EventDraft, 'allDay' | 'start' | 'end'> = {
    title: `Meeting with ${people.join(', ')}`, notes: '', date, location: { kind: 'in_app' },
    visibility: 'public', destination: 'authored', down: false, upTo: null, reminders: [],
  };
  return timed(base, start, length);
}

/** The day "See my week" focuses: today, or the same day next week. */
export function weekFocus(which: string, today: CivilDate, math: DayMath): CivilDate {
  return which === 'next' ? math.addDays(today, 7) : today;
}
