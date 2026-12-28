/**
 * `PushLifecycleStore` in this browser's IndexedDB: the database public/push-sw.js opens too, so
 * the worker can read the server key the page subscribed with and mark a renewal for the page.
 * BigInt cids are kept as they are (structured clone); a record that is not what this file wrote
 * is an error, never read as "no registrations".
 */
import {
  PUSH_LIFECYCLE_DB, PUSH_LIFECYCLE_STORE, REGISTRATIONS_RECORD, RESUBSCRIBED_RECORD, SERVER_KEY_RECORD,
  type PushLifecycleStore, type PushRegistration, type RegistrationsChange,
} from './lifecycle-store';

/** The worker opens version 1 and makes the store the same way. */
const VERSION: number = 1;

function isRegistration(value: unknown): value is PushRegistration {
  if (value === null || typeof value !== 'object') return false;
  const r: Record<string, unknown> = value as Record<string, unknown>;
  if (r.waits !== undefined && r.waits !== 'first' && r.waits !== 'again') return false;
  return typeof r.cid === 'bigint' && (r.endpoint === null || typeof r.endpoint === 'string') && typeof r.leaving === 'boolean';
}

function registrationsFrom(value: unknown): readonly PushRegistration[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isRegistration)) throw new Error('the push registrations kept in this browser are not readable');
  return value;
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve: (v: T) => void, reject: (e: unknown) => void): void => {
    request.onsuccess = (): void => resolve(request.result);
    request.onerror = (): void => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve: () => void, reject: (e: unknown) => void): void => {
    tx.oncomplete = (): void => resolve();
    tx.onerror = (): void => reject(tx.error);
    tx.onabort = (): void => reject(tx.error ?? new Error('the push lifecycle transaction was aborted'));
  });
}

/** `factory` is read at first use, so a module that builds this loads where there is no IndexedDB. */
export function indexedDbLifecycle(factory: () => IDBFactory): PushLifecycleStore {
  let opened: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    if (opened === null) {
      const request: IDBOpenDBRequest = factory().open(PUSH_LIFECYCLE_DB, VERSION);
      request.onupgradeneeded = (): void => {
        if (!request.result.objectStoreNames.contains(PUSH_LIFECYCLE_STORE)) request.result.createObjectStore(PUSH_LIFECYCLE_STORE);
      };
      opened = settled(request).catch((error: unknown): never => { opened = null; throw error; });
    }
    return opened;
  };
  const readWrite = async (): Promise<{ tx: IDBTransaction; store: IDBObjectStore }> => {
    const tx: IDBTransaction = (await open()).transaction(PUSH_LIFECYCLE_STORE, 'readwrite');
    return { tx, store: tx.objectStore(PUSH_LIFECYCLE_STORE) };
  };
  return {
    async update(change: RegistrationsChange): Promise<readonly PushRegistration[]> {
      const { tx, store } = await readWrite();
      const finished: Promise<void> = done(tx);
      let next: readonly PushRegistration[] = [];
      let unreadable: unknown = null;
      // Read, change and write inside one transaction: no await between them, or it commits early.
      const read: IDBRequest<unknown> = store.get(REGISTRATIONS_RECORD);
      read.onsuccess = (): void => {
        try {
          next = change(registrationsFrom(read.result));
          store.put(next, REGISTRATIONS_RECORD);
        } catch (error: unknown) {
          unreadable = error;
          tx.abort();
        }
      };
      try {
        await finished;
      } catch (error: unknown) {
        throw unreadable ?? error;
      }
      return next;
    },
    async rememberServerKey(key: Uint8Array): Promise<void> {
      const { tx, store } = await readWrite();
      store.put(Uint8Array.from(key), SERVER_KEY_RECORD);
      await done(tx);
    },
    async takeResubscribed(): Promise<boolean> {
      const { tx, store } = await readWrite();
      const finished: Promise<void> = done(tx);
      let marked: boolean = false;
      const read: IDBRequest<unknown> = store.get(RESUBSCRIBED_RECORD);
      read.onsuccess = (): void => {
        marked = read.result === true;
        if (marked) store.delete(RESUBSCRIBED_RECORD);
      };
      await finished;
      return marked;
    },
  };
}
