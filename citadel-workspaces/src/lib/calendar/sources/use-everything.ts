/**
 * The everything view's reads: every page source other than the one the Calendar opened on, its
 * own events and what members posted on it, each read once when the view is first shown and again
 * when a change touches that page. The context's own read (use-calendar-sources.ts) already holds
 * the context and the member's own events. A chat's calendar is kept in that chat's install, which
 * this one cannot read, so it says so rather than showing nothing.
 */
import { useEffect, useState } from 'react';
import type { StorageChange, Unsubscribe } from '@/lib/citadel-apps/host/glue-instance';
import type { CalendarEngine } from '../engine/calendar-engine';
import { PortRefused, refusalCopy, type CalendarPorts } from '../ports';
import { readSource, sourceOfChange, type SourceRead as Got } from '../read-sources';
import type { CalendarEntry } from '../store';
import type { CalendarSource } from './calendar-sources';

/** The most pages the everything view reads at once; more are listed and left off until filtered. */
export const MAX_EVERYTHING_PAGES: number = 40;

export type SourceLoad = { kind: 'loading' } | { kind: 'ready'; entries: readonly CalendarEntry[] } | { kind: 'failed'; reason: string };

export const CHAT_ELSEWHERE: string = 'open that chat to see its events';

async function readPage(ports: CalendarPorts, engine: CalendarEngine, node: string): Promise<CalendarEntry[]> {
  const [own, posted]: Got[] = await Promise.all([readSource(ports, engine, 'node', node), readSource(ports, engine, 'authored', node)]);
  return [...own.entries, ...posted.entries];
}

/** `sources` must keep its identity while it holds the same sources (the caller memoises it). */
export function useEverything(ports: CalendarPorts, engine: CalendarEngine, sources: readonly CalendarSource[], contextId: string, active: boolean): ReadonlyMap<string, SourceLoad> {
  const [loads, setLoads] = useState<ReadonlyMap<string, SourceLoad>>(new Map());
  useEffect(() => {
    if (!active) return undefined;
    let live: boolean = true;
    const set = (id: string, load: SourceLoad): void => { if (live) setLoads((held: ReadonlyMap<string, SourceLoad>) => new Map(held).set(id, load)); };
    const pages: CalendarSource[] = sources.filter((s: CalendarSource) => s.kind === 'page' && s.id !== contextId).slice(0, MAX_EVERYTHING_PAGES);
    const read = (s: CalendarSource): void => {
      set(s.id, { kind: 'loading' });
      readPage(ports, engine, s.nodeId as string).then((entries: CalendarEntry[]): void => set(s.id, { kind: 'ready', entries }), (e: unknown): void => {
        if (!(e instanceof PortRefused)) console.error(`[calendar] reading ${s.id} for the everything view failed`, e);
        set(s.id, { kind: 'failed', reason: e instanceof PortRefused ? refusalCopy(e.refused) : 'something went wrong reading it' });
      });
    };
    pages.forEach(read);
    for (const s of sources) if ((s.kind === 'group_chat' || s.kind === 'peer_chat') && s.id !== contextId) set(s.id, { kind: 'failed', reason: CHAT_ELSEWHERE });
    const off: Unsubscribe = ports.onStorageChanged((change: StorageChange): void => {
      for (const s of pages) if (sourceOfChange(change, s.nodeId as string) !== null && sourceOfChange(change, s.nodeId as string) !== 'private') read(s);
    });
    return (): void => { live = false; off(); };
  }, [ports, engine, sources, contextId, active]);
  return loads;
}
