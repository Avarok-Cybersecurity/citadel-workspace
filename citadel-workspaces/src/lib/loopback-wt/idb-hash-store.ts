/**
 * The hash store's IndexedDB record (hash-store.ts): one database of its own, one store, one key.
 * Kept apart from the agent's own store so clearing one never takes the other with it.
 */
import type { HashRecordPort, StoredHashes } from './hash-store';

const DB: string = 'citadel-loopback-wt';
const STORE: string = 'hashes';
const KEY: string = 'installed-agent';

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
