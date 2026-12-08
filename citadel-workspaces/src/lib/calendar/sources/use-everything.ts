/**
 * The everything view's reads: every page source other than the one the Calendar opened on, its
 * own events and what members posted on it, each read once when the view is first shown and again
 * when a change touches that page. The context's own read (use-calendar-sources.ts) already holds
 * the context and the member's own events. A chat's calendar is kept in that chat's install and is
 * read through it (chat-reads.ts), one chat after another; without a reader (no runtime on the
 * page) a chat says where its events can be seen rather than showing nothing.
 */
import { useEffect, useState } from 'react';
import type { StorageChange, Unsubscribe } from '@/lib/citadel-apps/host/glue-instance';
import type { CalendarEngine } from '../engine/calendar-engine';
import { PortRefused, refusalCopy, type CalendarPorts } from '../ports';
import { readSource, sourceOfChange, type SourceRead as Got } from '../read-sources';
import type { CalendarEntry } from '../store';
import type { CalendarSource } from './calendar-sources';
import { ChatUnbound, type ChatReader } from './chat-reads';

/** The most pages the everything view reads at once; more are listed and left off until filtered. */
export const MAX_EVERYTHING_PAGES: number = 40;

export type SourceLoad = { kind: 'loading' } | { kind: 'ready'; entries: readonly CalendarEntry[] } | { kind: 'failed'; reason: string };

export const CHAT_ELSEWHERE: string = 'open that chat to see its events';

async function readPage(ports: CalendarPorts, engine: CalendarEngine, node: string): Promise<CalendarEntry[]> {
  const [own, posted]: Got[] = await Promise.all([readSource(ports, engine, 'node', node), readSource(ports, engine, 'authored', node)]);
  return [...own.entries, ...posted.entries];
}

const failure = (e: unknown): SourceLoad => ({ kind: 'failed', reason: e instanceof PortRefused ? refusalCopy(e.refused) : e instanceof ChatUnbound ? e.message : 'something went wrong reading it' });

/** `sources` must keep its identity while it holds the same sources (the caller memoises it), as must `readChat`. */
export function useEverything(ports: CalendarPorts, engine: CalendarEngine, sources: readonly CalendarSource[], contextId: string, active: boolean, readChat: ChatReader | null): ReadonlyMap<string, SourceLoad> {
  const [loads, setLoads] = useState<ReadonlyMap<string, SourceLoad>>(new Map());
  useEffect(() => {
    if (!active) return undefined;
    let live: boolean = true;
    const set = (id: string, load: SourceLoad): void => { if (live) setLoads((held: ReadonlyMap<string, SourceLoad>) => new Map(held).set(id, load)); };
    // A re-read keeps what was read until the new set arrives: marked loading, a page's events left the screen meanwhile.
    const loading = (id: string): void => { if (live) setLoads((held: ReadonlyMap<string, SourceLoad>) => (held.get(id)?.kind === 'ready' ? held : new Map(held).set(id, { kind: 'loading' }))); };
    const pages: CalendarSource[] = sources.filter((s: CalendarSource) => s.kind === 'page' && s.id !== contextId).slice(0, MAX_EVERYTHING_PAGES);
    const read = (s: CalendarSource): void => {
      loading(s.id);
      readPage(ports, engine, s.nodeId as string).then((entries: CalendarEntry[]): void => set(s.id, { kind: 'ready', entries }), (e: unknown): void => {
        if (!(e instanceof PortRefused)) console.error(`[calendar] reading ${s.id} for the everything view failed`, e);
        set(s.id, failure(e));
      });
    };
    pages.forEach(read);
    const watches: Unsubscribe[] = [];
    const chats: CalendarSource[] = sources.filter((s: CalendarSource) => (s.kind === 'group_chat' || s.kind === 'peer_chat') && s.id !== contextId);
    if (readChat === null) for (const s of chats) set(s.id, { kind: 'failed', reason: CHAT_ELSEWHERE });
    else {
      for (const s of chats) set(s.id, { kind: 'loading' });
      // One chat read at a time, a change's re-read queued behind those before it.
      let queue: Promise<void> = Promise.resolve();
      const readChatSource = (s: CalendarSource): void => {
        queue = queue.then(async (): Promise<void> => {
          if (!live) return;
          try {
            set(s.id, { kind: 'ready', entries: await readChat.read(s.id) });
          } catch (e: unknown) {
            if (!(e instanceof PortRefused || e instanceof ChatUnbound)) console.error(`[calendar] reading ${s.id} for the everything view failed`, e);
            set(s.id, failure(e));
          }
        });
      };
      chats.forEach(readChatSource);
      watches.push(...chats.map((s: CalendarSource): Unsubscribe => readChat.watch(s.id, (): void => readChatSource(s))));
    }
    const off: Unsubscribe = ports.onStorageChanged((change: StorageChange): void => {
      for (const s of pages) {
        const touched: string | null = sourceOfChange(change, s.nodeId as string);
        if (touched === 'node' || touched === 'authored') read(s);
      }
    });
    return (): void => { live = false; off(); watches.forEach((stop: Unsubscribe) => stop()); };
  }, [ports, engine, sources, contextId, active, readChat]);
  return loads;
}
