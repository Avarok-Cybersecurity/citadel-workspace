/**
 * A chat's Calendar hears its own writes to the chat's store. Nothing announces a write to an
 * install's shared store (`scope`): the kernel announces only a node's stores (storage_notice.rs),
 * and the page only the member's own (own-store-writes.ts). The chat's other members hear a change
 * on the Calendar's `cal` topic (cal-topic.ts); the writer is not sent its own publish, so without
 * this its event would not appear until the chat's Calendar was opened again. Each write to `scope`
 * these ports make is told, once it is answered ok, to these ports' own listeners, as the kernel's
 * notice would be: the store and the key, never a value. Pure over the ports it wraps.
 */
import type { StorageChange, Unsubscribe } from '@/lib/citadel-apps/host/glue-instance';
import type { CalendarPorts, CalendarStore } from './ports';

export function withScopeEcho(ports: CalendarPorts): CalendarPorts {
  const listeners: Set<(change: StorageChange) => void> = new Set();
  const echo = (store: CalendarStore, keys: readonly string[]): void => {
    if (store.kind !== 'scope') return;
    for (const key of keys) for (const listener of [...listeners]) listener({ backend: 'scope', key });
  };
  const { storage } = ports;
  return {
    ...ports,
    storage: {
      ...storage,
      set: async (store: CalendarStore, key: string, value: Uint8Array): Promise<void> => { await storage.set(store, key, value); echo(store, [key]); },
      setMany: async (store: CalendarStore, entries: readonly { key: string; value: Uint8Array }[]): Promise<void> => { await storage.setMany(store, entries); echo(store, entries.map((e: { key: string }) => e.key)); },
      remove: async (store: CalendarStore, key: string): Promise<void> => { await storage.remove(store, key); echo(store, [key]); },
    },
    onStorageChanged: (listener: (change: StorageChange) => void): Unsubscribe => {
      listeners.add(listener);
      const off: Unsubscribe = ports.onStorageChanged(listener);
      return (): void => { listeners.delete(listener); off(); };
    },
  };
}
