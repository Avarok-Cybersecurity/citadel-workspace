/** The words a row says when it changed, and the heading it stands under when rows are grouped by date. Pure. */
import { formatBytes } from '@/lib/format-bytes';
import type { ExplorerEntry } from './entries';

/** What stands where a value is not known, or does not exist: a folder's size. */
export const NONE: string = '--';

const DAY_MS: number = 86_400_000;

function midnight(at: number): number {
  const d: Date = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
/** Whole days between two times by the calendar, so a day of 23 or 25 hours still counts as one. */
const daysBefore = (at: number, now: number): number => Math.round((midnight(now) - midnight(at)) / DAY_MS);

export type DateGroup = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Previous 30 days' | 'Earlier' | 'No date';

export function dateGroup(at: number | null, now: number): DateGroup {
  if (at === null) return 'No date';
  const days: number = daysBefore(at, now);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days <= 7) return 'Previous 7 days';
  return days <= 30 ? 'Previous 30 days' : 'Earlier';
}

export interface DateWords { readonly time: Intl.DateTimeFormat; readonly day: Intl.DateTimeFormat }
/** Built once per reader: making one per row is most of what drawing a long list would cost. `locale` undefined asks the browser. */
export function dateWords(locale: string | undefined): DateWords {
  return { time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }), day: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' }) };
}

export function changedAt(at: number | null, now: number, words: DateWords): string {
  if (at === null) return NONE;
  const days: number = daysBefore(at, now);
  return `${days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : words.day.format(at)} at ${words.time.format(at)}`;
}

export const sizeOf = (entry: ExplorerEntry): string => (entry.size === null ? NONE : formatBytes(entry.size));

/** A narrow row's second line: when it changed and how large it is, or what it is where neither is known. */
export function underName(entry: ExplorerEntry, now: number, words: DateWords): string {
  const parts: string[] = [entry.at === null ? entry.kind : changedAt(entry.at, now, words)];
  if (entry.size !== null) parts.push(sizeOf(entry));
  return parts.join(' · ');
}
