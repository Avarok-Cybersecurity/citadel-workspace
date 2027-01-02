/**
 * What apps left behind on a desktop, and what of it is shown as suspended. An entry is what one
 * running instance of an app last handed over; it stays until that instance stops cleanly or the
 * person throws it away. It is shown as a grey box once nothing runs it and the window it was in is
 * not there any more: a window that is still open starts from it again. The person's own; nobody
 * else is told of it. Pure.
 */
import { timeOfDay } from '../time-of-day';
import type { Rect, WindowMode } from '../window-types';

export interface Place { readonly desk: string; readonly id: number }
/** A window, as it stands now. */
export interface InWindow { readonly place: Place; readonly title: string; readonly rect: Rect; readonly mode: WindowMode; /** The file it is on; null for none. */ readonly file: string | null }
export interface KeptState { readonly version: number; readonly bytes: Uint8Array }
/** `late`: no answer in time. `failed`: it said it could not. `crashed`: it ended by itself. `unreadable`: the app cannot read it. */
export type Trouble = 'late' | 'failed' | 'crashed' | 'unreadable';
const TROUBLES: readonly string[] = ['late', 'failed', 'crashed', 'unreadable'] satisfies readonly Trouble[];

export interface SuspendedEntry {
  readonly id: string;
  readonly place: Place;
  readonly appId: string;
  readonly appName: string;
  readonly appVersion: string;
  /** The file it was open on; null for none. */
  readonly file: string | null;
  /** What the window was called. */
  readonly title: string;
  /** The app's own line. */
  readonly tooltip: string;
  /** What it handed over; null when nothing was unsaved and the person put it aside: it opens from its start, where it was. */
  readonly kept: KeptState | null;
  /** When it was handed over or put aside, in wall-clock ms. */
  readonly at: number;
  readonly rect: Rect;
  readonly mode: WindowMode;
  readonly trouble: Trouble | null;
}

export interface Suspended {
  readonly entries: readonly SuspendedEntry[];
  /** The entries an instance runs from, in any tab of this browser. */
  readonly running: ReadonlySet<string>;
  /** Of those, the ones of this page, by the window they are in. */
  readonly here: ReadonlyMap<string, string>;
}
export const NOTHING_SUSPENDED: Suspended = { entries: [], running: new Set(), here: new Map() };

export const placeKey = (p: Place): string => `${p.desk}#${p.id}`;
const newestFirst = (a: SuspendedEntry, b: SuspendedEntry): number => b.at - a.at;

/** The entries the window at `place` may start from, the newest first. */
export const startsFor = (entries: readonly SuspendedEntry[], place: Place, appId: string, file: string | null): readonly SuspendedEntry[] =>
  entries.filter((e: SuspendedEntry): boolean => placeKey(e.place) === placeKey(place) && e.appId === appId && e.file === file).sort(newestFirst);

export interface Windows {
  /** The desktop on screen. */
  readonly current: string;
  /** The desktops side by side. */
  readonly desks: readonly string[];
  /** Every window there is, as `placeKey` writes it. */
  readonly open: ReadonlySet<string>;
}
/** The boxes of the desktop on screen, the newest first. What belongs to a desktop that is not there any more is shown on this one. */
export const boxesOn = (suspended: Suspended, windows: Windows): readonly SuspendedEntry[] => boxesIn(suspended, windows, [windows.current]);
/** The boxes of every desktop of `read`, those whose windows are known. */
export function boxesIn({ entries, running, here }: Suspended, { desks, open }: Omit<Windows, 'current'>, read: readonly string[]): readonly SuspendedEntry[] {
  return entries.filter((e: SuspendedEntry): boolean => {
    if (running.has(e.id)) return false;
    if (!read.includes(e.place.desk) && desks.includes(e.place.desk)) return false;
    const window: string = placeKey(e.place);
    return !desks.includes(e.place.desk) || !open.has(window) || (here.has(window) && here.get(window) !== e.id) || e.trouble === 'unreadable';
  }).sort(newestFirst);
}

/** How many boxes are drawn one by one; the rest are behind "+n", which takes a place itself. */
export function sharedOut<T>(boxes: readonly T[], most: number): { readonly shown: readonly T[]; readonly rest: readonly T[] } {
  return boxes.length <= most ? { shown: boxes, rest: [] } : { shown: boxes.slice(0, most - 1), rest: boxes.slice(most - 1) };
}
export const mostBoxes = (deskW: number, phone: boolean): number => (phone ? 3 : deskW < 900 ? 4 : 7);

/** What is installed of an app for this person now: its versions, or that it is not; null while that is not known. */
export type InstalledNow = { readonly versions: readonly string[] } | null;
export interface Card {
  /** The desktop's own sentence; null when all went well. */
  readonly said: string | null;
  readonly can: 'resume' | 'save' | 'install';
}

export function cardOf(e: SuspendedEntry, installed: InstalledNow, locale?: string): Card {
  const at: string = `Kept as it was at ${timeOfDay(e.at, locale)}.`;
  if (installed?.versions.length === 0) return { said: `${e.appName} is no longer installed here.`, can: 'install' };
  if (e.trouble === 'unreadable') return { said: `The ${e.appName} installed here cannot open what this one kept.`, can: 'save' };
  if (e.trouble === 'late') return { said: `${e.appName} did not answer in time. ${at}`, can: 'resume' };
  if (e.trouble === 'failed') return { said: `${e.appName} reported an error when it was closed. ${at}`, can: 'resume' };
  if (e.trouble === 'crashed') return { said: `${e.appName} stopped by itself. ${at}`, can: 'resume' };
  if (installed !== null && !installed.versions.includes(e.appVersion)) return { said: `${e.appName} was updated while suspended. It opens what it kept.`, can: 'resume' };
  return { said: null, can: 'resume' };
}

/** The name of a copy of what was kept: text as text, anything else as it is. */
export function copyOf(e: SuspendedEntry): { readonly name: string; readonly bytes: Uint8Array } | null {
  if (e.kept === null) return null;
  const title: string = e.title.replace(/[/\\\p{Cc}]+/gu, '-').trim() || e.appName;
  // What follows a zero byte is the app's own.
  const end: number = e.kept.bytes.indexOf(0);
  const bytes: Uint8Array = end < 0 ? e.kept.bytes : e.kept.bytes.slice(0, end);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { name: /\.(?:txt|md)$/i.test(title) ? title : `${title}.txt`, bytes };
  } catch {
    return { name: `${title}.bin`, bytes: e.kept.bytes };
  }
}

type Fields = Readonly<Record<string, unknown>>;
const NOTHING_KEPT_FIELDS: Fields = { version: 0, bytes: new Uint8Array() };
const text = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const fields = (v: unknown): Fields => (typeof v === 'object' && v !== null ? (v as Fields) : {});
/** An entry as it was written; null for anything else. */
export function readEntry(raw: unknown): SuspendedEntry | null {
  const e: Fields = fields(raw);
  const [place, kept, rect]: readonly Fields[] = [fields(e.place), e.kept === null ? NOTHING_KEPT_FIELDS : fields(e.kept), fields(e.rect)];
  const ok: boolean = [e.id, e.appId, e.appName, e.appVersion, e.title, e.tooltip, place.desk].every(text) && [place.id, e.at, kept.version, rect.x, rect.y, rect.w, rect.h].every(num)
    && ArrayBuffer.isView(kept.bytes) && (e.file === null || text(e.file)) && ['normal', 'maximised', 'left', 'right'].includes(String(e.mode)) && (e.trouble === null || TROUBLES.includes(String(e.trouble)));
  return ok ? (raw as SuspendedEntry) : null;
}
