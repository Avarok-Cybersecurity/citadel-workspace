/**
 * Whether this device has a network at all, as the browser reports it (`navigator.onLine`).
 *
 * With none, nothing about anybody else is news: a contact's chat went on saying "Online · Relayed"
 * for as long as the reader's own link was cut (live audit, 2026-12-26). Every surface that shows a
 * contact's presence asks here first.
 */
import { useSyncExternalStore } from 'react';
import { networkOnline, type BooleanSignal } from '@/lib/browser-signals';

const network: BooleanSignal = networkOnline(window);

export const deviceOnline: { readonly get: () => boolean; readonly subscribe: (changed: () => void) => () => void } = {
  get: network.read,
  subscribe: network.subscribe,
};

export function useDeviceOnline(): boolean {
  return useSyncExternalStore(deviceOnline.subscribe, deviceOnline.get);
}

/** Somebody else's presence as it may be shown here: with this device offline, not known. */
export function usePresenceFromHere(presence: boolean | null): boolean | null {
  return useDeviceOnline() ? presence : null;
}
