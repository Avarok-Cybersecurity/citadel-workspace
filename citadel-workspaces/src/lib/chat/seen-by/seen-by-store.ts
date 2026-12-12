/**
 * The seen-by rows of one conversation, held outside React so a cursor that moves wakes only the
 * rows it changed: in a space of hundreds of members and thousands of messages, one member reading
 * must not re-render the transcript.
 *
 * Each row reads `at(messageId)` with useSyncExternalStore. A row whose readers did not change keeps
 * the same array, and only the rows a change touched are told. The source is listened to only while
 * some row is, and read on demand otherwise.
 */
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';
import { notifyEach } from '@/lib/notify-listeners';
import { placeReaders, type HeldMessage, type SeenByReader } from './seen-by-placement';

/** What the placement is made from, live. */
export interface SeenBySource {
  /** The stored messages, oldest first. */
  messages(): readonly HeldMessage[];
  /** Member username to the last message they have read, oldest move first. */
  cursors(): ReadonlyMap<string, string>;
  /** The members now; null while not known. */
  members(): readonly RosterEntry[] | null;
  /** The viewer's username among them; null while not known, which places nobody. */
  self(): string | null;
  /** Fires when any of the three may have changed. */
  subscribe(listener: () => void): () => void;
}

export interface SeenByPort {
  /** The readers whose face sits under `messageId`, most recent first; the same array while unchanged. */
  at(messageId: string): readonly SeenByReader[];
  subscribe(messageId: string, listener: () => void): () => void;
}

const NOBODY: readonly SeenByReader[] = Object.freeze([]);

const sameReaders = (a: readonly SeenByReader[], b: readonly SeenByReader[]): boolean =>
  a.length === b.length && a.every((r: SeenByReader, i: number): boolean => r.username === b[i].username && r.name === b[i].name);

export function seenByStore(source: SeenBySource): SeenByPort {
  let placed: ReadonlyMap<string, readonly SeenByReader[]> = new Map();
  const rows: Map<string, Set<() => void>> = new Map();
  let stopSource: (() => void) | null = null;
  let readThisTask: boolean = false;

  /** Places the readers again, keeping the array of every row that did not change; returns the rows that did. */
  const refresh = (): Set<string> => {
    const next: Map<string, readonly SeenByReader[]> = new Map();
    const changed: Set<string> = new Set();
    const selfUsername: string | null = source.self();
    const fresh: ReadonlyMap<string, readonly SeenByReader[]> = selfUsername === null ? new Map() : placeReaders({ messages: source.messages(), cursors: source.cursors(), members: source.members(), selfUsername });
    for (const [id, readers] of fresh) {
      const held: readonly SeenByReader[] | undefined = placed.get(id);
      const kept: readonly SeenByReader[] = held !== undefined && sameReaders(held, readers) ? held : readers;
      next.set(id, kept);
      if (kept !== held) changed.add(id);
    }
    for (const id of placed.keys()) if (!next.has(id)) changed.add(id);
    placed = next;
    return changed;
  };

  const onSource = (): void => {
    for (const id of refresh()) {
      const listeners: Set<() => void> | undefined = rows.get(id);
      if (listeners !== undefined) notifyEach(listeners, 'seen-by row');
    }
  };

  return {
    // Kept current by onSource while listened to. While not, read afresh once per task: a transcript
    // of thousands of rows renders before any of them subscribes, and must not place the readers once each.
    at: (messageId: string): readonly SeenByReader[] => {
      if (stopSource === null && !readThisTask) {
        refresh();
        readThisTask = true;
        queueMicrotask((): void => { readThisTask = false; });
      }
      return placed.get(messageId) ?? NOBODY;
    },
    subscribe: (messageId: string, listener: () => void): (() => void) => {
      const listeners: Set<() => void> = rows.get(messageId) ?? new Set();
      listeners.add(listener);
      rows.set(messageId, listeners);
      if (stopSource === null) { refresh(); stopSource = source.subscribe(onSource); }
      return (): void => {
        listeners.delete(listener);
        if (listeners.size === 0) rows.delete(messageId);
        if (rows.size === 0 && stopSource !== null) { stopSource(); stopSource = null; }
      };
    },
  };
}
