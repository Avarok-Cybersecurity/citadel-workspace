/**
 * An IndexedDB with one store per database, enough for device-wake-key.js, wake-anchors.js,
 * wake-display.js and push-sw.js. Neither jsdom nor node has IndexedDB; the files under test
 * use it only through open, one object store, and get/getAll/getAllKeys/add/put/delete.
 */
export function memoryIndexedDB(databases: Map<string, Map<string, unknown>>): unknown {
  const settle = (r: Record<string, unknown>, run: () => unknown): Record<string, unknown> => {
    queueMicrotask(() => {
      try {
        r.result = run();
        (r.onsuccess as (() => void) | undefined)?.();
      } catch (error: unknown) {
        r.error = error;
        (r.onerror as (() => void) | undefined)?.();
      }
    });
    return r;
  };
  type Store = {
    get: (key: string) => unknown; getAll: () => unknown; getAllKeys: () => unknown;
    add: (value: unknown, key: string) => unknown; put: (value: unknown, key: string) => unknown; delete: (key: string) => unknown;
  };
  const storeOver = (stored: Map<string, unknown>): Store => ({
    get: (key: string): unknown => settle({}, () => stored.get(key)),
    getAll: (): unknown => settle({}, () => [...stored.values()]),
    getAllKeys: (): unknown => settle({}, () => [...stored.keys()]),
    add: (value: unknown, key: string): unknown => settle({}, () => {
      if (stored.has(key)) throw Object.assign(new Error('Key already exists'), { name: 'ConstraintError' });
      stored.set(key, value);
      return key;
    }),
    put: (value: unknown, key: string): unknown => settle({}, () => { stored.set(key, value); return key; }),
    delete: (key: string): unknown => settle({}, () => { stored.delete(key); }),
  });
  return {
    open: (name: string): unknown => {
      const stored: Map<string, unknown> = databases.get(name) ?? new Map();
      databases.set(name, stored);
      const store: Store = storeOver(stored);
      const db: { createObjectStore: () => void; transaction: () => unknown } = { createObjectStore: (): void => undefined, transaction: (): unknown => ({ objectStore: (): unknown => store }) };
      const r: Record<string, unknown> = { result: db };
      queueMicrotask(() => (r.onupgradeneeded as (() => void) | undefined)?.());
      return settle(r, () => db);
    },
  };
}
