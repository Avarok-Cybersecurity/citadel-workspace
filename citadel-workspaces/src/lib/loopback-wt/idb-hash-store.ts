/**
 * The hash store's IndexedDB record (hash-store.ts), and whether an installed agent ever answered
 * on this browser (installed-agent-evidence.ts), and whether one was given its accounts for good
 * (given-copy.ts): one database of their own, one store, a key each.
 * Kept apart from the agent's own store so clearing one never takes the other with it.
 */
import type { HashRecordPort, StoredHashes } from './hash-store';
import { ANSWERED_RECORD } from './answered-record.mjs';

const DB: string = ANSWERED_RECORD.db;
const STORE: string = ANSWERED_RECORD.store;
const KEY: string = 'installed-agent';
const ANSWERED_KEY: string = ANSWERED_RECORD.key;
const GIVEN_KEY: string = 'accounts-given';

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req: IDBOpenDBRequest = factory.open(DB, 1);
    req.onupgradeneeded = (): void => { req.result.createObjectStore(STORE); };
    req.onsuccess = (): void => resolve(req.result);
    req.onerror = (): void => reject(req.error ?? new Error(`could not open ${DB}`));
  });
}

function run<T>(factory: IDBFactory, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb(factory).then((db: IDBDatabase) => new Promise<T>((resolve, reject) => {
    const tx: IDBTransaction = db.transaction(STORE, mode);
    const req: IDBRequest<T> = op(tx.objectStore(STORE));
    tx.oncomplete = (): void => { db.close(); resolve(req.result); };
    tx.onerror = (): void => { db.close(); reject(tx.error ?? new Error(`${DB} ${mode} failed`)); };
    tx.onabort = (): void => { db.close(); reject(tx.error ?? new Error(`${DB} ${mode} aborted`)); };
  }));
}

export function indexedDbHashRecord(factory: IDBFactory): HashRecordPort {
  return {
    read: (): Promise<unknown> => run<unknown>(factory, 'readonly', (s: IDBObjectStore) => s.get(KEY)),
    write: async (record: StoredHashes): Promise<void> => { await run(factory, 'readwrite', (s: IDBObjectStore) => s.put(record, KEY)); },
  };
}

/** Whether an installed agent ever answered a dial from this browser; written the first time one does. */
export interface AnsweredHerePort {
  read(): Promise<boolean>;
  mark(): Promise<void>;
}

export function indexedDbAnsweredRecord(factory: IDBFactory): AnsweredHerePort {
  return {
    read: async (): Promise<boolean> => (await run<unknown>(factory, 'readonly', (s: IDBObjectStore) => s.get(ANSWERED_KEY))) === true,
    mark: async (): Promise<void> => { await run(factory, 'readwrite', (s: IDBObjectStore) => s.put(true, ANSWERED_KEY)); },
  };
}

/** Until when this browser's copy was current, where an installed agent has the accounts and copies nothing back (given-copy.ts). */
export interface GivenCopyPort {
  read(): Promise<number | null>;
  write(currentUntilMs: number): Promise<void>;
  clear(): Promise<void>;
}

export function indexedDbGivenCopyRecord(factory: IDBFactory): GivenCopyPort {
  return {
    read: async (): Promise<number | null> => {
      const kept: unknown = await run<unknown>(factory, 'readonly', (s: IDBObjectStore) => s.get(GIVEN_KEY));
      if (kept === undefined) return null;
      if (typeof kept !== 'number') throw new Error(`${DB} ${GIVEN_KEY} holds no date`);
      return kept;
    },
    write: async (currentUntilMs: number): Promise<void> => { await run(factory, 'readwrite', (s: IDBObjectStore) => s.put(currentUntilMs, GIVEN_KEY)); },
    clear: async (): Promise<void> => { await run<undefined>(factory, 'readwrite', (s: IDBObjectStore) => s.delete(GIVEN_KEY)); },
  };
}
