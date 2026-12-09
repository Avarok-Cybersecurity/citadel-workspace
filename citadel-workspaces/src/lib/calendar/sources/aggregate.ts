/**
 * What the Calendar shows: in the context view, the events of the place it was opened on; in the
 * everything view, the events of every source the member can see, each kept under the source it
 * came from (so its chip takes that source's colour), only the sources the member left switched
 * on, and one event shown once however many routes it arrived by (a page's own event, its
 * projection on the page below, its pull up to the page above). Pure.
 */
import type { CalendarEntry } from '../store';
import { MINE_ID } from './calendar-sources';

export type ViewMode = 'context' | 'everything';

export interface SourceRead {
  readonly sourceId: string;
  readonly entries: readonly CalendarEntry[];
}

export interface Aggregate {
  readonly entries: ReadonlyMap<string, CalendarEntry>;
  /** Entry key -> the source it is shown under. */
  readonly sourceOf: ReadonlyMap<string, string>;
}

/**
 * The event a propagated copy stands for, and the event an official or posted entry is: its origin
 * page and id. A member's private entry is their own copy (a booking's copy, an import) and is
 * never the same as anything else, so it has no identity here.
 */
export function eventIdentity(entry: CalendarEntry): string | null {
  if (entry.source === 'private') return null;
  if (entry.source !== 'inherited') return `${entry.event.origin_node}\u0000${entry.event.id}`;
  const storageKey: string = decodeURIComponent(entry.key.split('/').pop() ?? '');
  const [, , origin, id] = storageKey.split('/');
  if (origin === undefined || id === undefined) throw new Error(`an inherited entry's key names no origin: ${storageKey}`);
  return `${origin}\u0000${id}`;
}

const isCopy = (entry: CalendarEntry): boolean => entry.source === 'inherited' || entry.source === 'up_pulled';

export function aggregate(reads: readonly SourceRead[], shown: ReadonlySet<string>): Aggregate {
  const kept: { entry: CalendarEntry; sourceId: string }[] = [];
  const originals: Set<string> = new Set();
  for (const { sourceId, entries } of reads) {
    if (!shown.has(sourceId)) continue;
    for (const entry of entries) {
      kept.push({ entry, sourceId });
      const id: string | null = eventIdentity(entry);
      if (id !== null && !isCopy(entry)) originals.add(id);
    }
  }
  const entries: Map<string, CalendarEntry> = new Map();
  const sourceOf: Map<string, string> = new Map();
  const copies: Set<string> = new Set();
  for (const { entry, sourceId } of kept) {
    const id: string | null = eventIdentity(entry);
    // A copy gives way to the event read where it was made, and two copies of one event are one.
    if (isCopy(entry) && id !== null && (originals.has(id) || copies.has(id))) continue;
    if (isCopy(entry) && id !== null) copies.add(id);
    entries.set(entry.key, entry);
    sourceOf.set(entry.key, sourceId);
  }
  return { entries, sourceOf };
}

/**
 * The context's own read, split into what belongs to the place and the member's private events:
 * on a page, a private event the member made there belongs to it; one made elsewhere is the
 * member's own source, shown in the everything view. In a chat (`nodeId` null) every private
 * event read was made there, since the chat's install keeps its own, so all of them belong to it.
 */
export function splitContextRead(contextId: string, nodeId: string | null, entries: Iterable<CalendarEntry>): SourceRead[] {
  const here: CalendarEntry[] = [];
  const mine: CalendarEntry[] = [];
  for (const e of entries) {
    const elsewhere: boolean = e.source === 'private' && nodeId !== null && e.event.origin_node !== nodeId;
    (elsewhere ? mine : here).push(e);
  }
  return contextId === MINE_ID ? [{ sourceId: MINE_ID, entries: [...here, ...mine] }] : [{ sourceId: contextId, entries: here }, { sourceId: MINE_ID, entries: mine }];
}

/** The sources a view shows: the context alone, or every source the member left on. */
export function shownSources(mode: ViewMode, contextId: string, on: ReadonlySet<string>): ReadonlySet<string> {
  return mode === 'context' ? new Set([contextId]) : on;
}
