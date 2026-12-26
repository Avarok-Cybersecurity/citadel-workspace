/**
 * Whether this device has a network at all, as the browser reports it (`navigator.onLine`).
 *
 * With none, nothing about anybody else is news: a contact's chat went on saying "Online · Relayed"
 * for as long as the reader's own link was cut (live audit, 2026-12-26). Every surface that shows a
 * contact's presence asks here first.
 */
import { useSyncExternalStore } from 'react';

export const deviceOnline: { readonly get: () => boolean; readonly subscribe: (changed: () => void) => () => void } = {
  get: (): boolean => navigator.onLine,
  subscribe: (changed: () => void): (() => void) => {
    window.addEventListener('online', changed);
    window.addEventListener('offline', changed);
    return (): void => {
      window.removeEventListener('online', changed);
      window.removeEventListener('offline', changed);
    };
  },
};

export function useDeviceOnline(): boolean {
  return useSyncExternalStore(deviceOnline.subscribe, deviceOnline.get);
}

/** Somebody else's presence as it may be shown here: with this device offline, not known. */
export function usePresenceFromHere(presence: boolean | null): boolean | null {
  return useDeviceOnline() ? presence : null;
}
