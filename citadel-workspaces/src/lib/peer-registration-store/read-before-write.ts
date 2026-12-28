/**
 * Read an account's key before the first write to it.
 *
 * `local-db-client` refuses to write a key that was never successfully read,
 * because every write here replaces the WHOLE list. That guard is right. What
 * was missing is anything that reads the key a write is about to target.
 *
 * The store reads at boot, from `ConnectionManager.initialize()`, which runs
 * before anyone signs in. With no session the keys are the unscoped legacy ones,
 * so those were the only keys ever read. After sign-in every write went to
 * `…_<cid>`, which nothing read, and every write was refused for the life of the
 * tab: incoming requests, outgoing requests and their removals all lived in
 * memory only, and a request that existed before a reload never came back.
 * The refusal also rejected out of `removeRequestByPeerCid`, which an
 * auto-accept awaits, so the accept stopped before it announced itself and
 * dialled the peer.
 *
 * So a write first reads the key it is about to write, if nothing has, and
 * MERGES what is stored into memory rather than replacing memory with it: the
 * in-memory list can hold a request that arrived before the read, and replacing
 * would drop it. A removal (`drop`) takes effect in memory at once and is
 * remembered until the key has been read, so the merge cannot bring back what
 * was removed, and the write that follows removes it from storage too. Nothing
 * on screen waits for storage: a slow or failed read delays only the write.
 *
 * A read that fails leaves the key unread, so the write is still refused and
 * the next write reads again. Nothing here weakens the guard; it supplies the
 * read the guard was waiting for.
 */
import { debugLog } from '@/lib/debug-config';
import { wasRead, type LoadOutcome } from './local-db-client';

export interface AccountList<T> {
  /** The key this account's list is written to now. */
  key: () => string;
  /** Read the key, handing each batch of stored entries to `onLoaded`. */
  load: (onLoaded: (stored: T[]) => Promise<void>) => Promise<LoadOutcome>;
  /** Write the whole list. Refused by `local-db-client` unless `key()` was read. */
  write: (list: T[]) => Promise<void>;
  current: () => T[];
  replace: (next: T[]) => void;
  /** Whether two entries are one request. The in-memory entry is kept. */
  same: (a: T, b: T) => boolean;
  /** Told about stored entries the read added to memory. */
  surfaced: (added: T[]) => Promise<void>;
}

/** Returns the list without the entries a removal takes out. */
export type Removal<T> = (list: T[]) => T[];

export interface ReadBeforeWrite<T> {
  /** Read the current key unless it has been; one read per key at a time. */
  read: () => Promise<void>;
  /**
   * As `read`, for a caller that knows a read made from here on is answered where one already
   * running may be refused: the running one is waited for, and the key is read after it unless
   * that read succeeded.
   */
  readOnceAnswerable: () => Promise<void>;
  /** Read if needed, then write the whole list. */
  write: () => Promise<void>;
  /** Remove from memory now, and from whatever a later read finds. Returns what memory held. */
  drop: (removal: Removal<T>) => T[];
  /** Whether the current key still has to be read before it can be written. */
  unread: () => boolean;
}

export function readBeforeWrite<T>(list: AccountList<T>): ReadBeforeWrite<T> {
  const reading: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  /** Removals made before their key was read, kept out of the merge. */
  const dropped: Map<string, Removal<T>[]> = new Map<string, Removal<T>[]>();
  const isDropped = (key: string, entry: T): boolean =>
    (dropped.get(key) ?? []).some((removal: Removal<T>): boolean => removal([entry]).length === 0);

  const merge = (key: string) => async (stored: T[]): Promise<void> => {
    const held: T[] = list.current();
    const added: T[] = stored.filter((s: T): boolean =>
      !held.some((h: T): boolean => list.same(h, s)) && !isDropped(key, s));
    if (added.length === 0) return;
    list.replace([...held, ...added]);
    await list.surfaced(added);
  };

  const read = (): Promise<void> => {
    const key: string = list.key();
    if (wasRead(key)) return Promise.resolve();
    const running: Promise<void> | undefined = reading.get(key);
    if (running) return running;
    const started: Promise<void> = list.load(merge(key))
      .then((outcome: LoadOutcome): void => {
        if (wasRead(key)) dropped.delete(key);
        if (outcome === 'failed') debugLog('PeerRegistrationStore', `Could not read ${key}; it stays unwritable until a read succeeds`);
      })
      .finally((): void => { reading.delete(key); });
    reading.set(key, started);
    return started;
  };

  const readOnceAnswerable = (): Promise<void> => {
    const running: Promise<void> | undefined = reading.get(list.key());
    return running ? running.then(read, read) : read();
  };

  return {
    read,
    readOnceAnswerable,
    write: async (): Promise<void> => {
      await read();
      await list.write(list.current());
    },
    drop: (removal: Removal<T>): T[] => {
      const key: string = list.key();
      const held: T[] = list.current();
      const remaining: T[] = removal(held);
      if (remaining.length !== held.length) list.replace(remaining);
      if (!wasRead(key)) dropped.set(key, [...(dropped.get(key) ?? []), removal]);
      return held;
    },
    unread: (): boolean => !wasRead(list.key()),
  };
}
