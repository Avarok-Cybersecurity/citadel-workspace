/**
 * Who asked the App Store to open, and on what: the sidebar or Settings (browse), an app link (a
 * listing, maybe a space), a document's app zone (the same link), a space's "+" (the apps that can
 * be a tab there, listing-for-tab.ts) or a chat (the chat offered as where an app goes). The store
 * is a page in the main area (`/workspace?section=apps`); the host on every signed-in route
 * (AppStoreHost.tsx) takes a new request there and records where it came from, so the page can
 * offer the place it was opened from and go back to it.
 */
import { useSyncExternalStore } from 'react';
import type { AppLink } from './app-link';
import type { ChatPlace } from './chat-scope';
import { notifyEach } from '@/lib/notify-listeners';

/** The space a tab is being added to, and how: the space pane's own write (use-node-tabs.ts). */
export interface TabTarget {
  nodeId: string;
  /** The space's app tabs now: an app already among them is not offered. */
  tabs: readonly string[];
  /** Appends `appId` to the space's tabs; false when it was not (the refusal is already shown). */
  add: (appId: string) => Promise<boolean>;
}

/** `themes` opens Browse on the desktop themes. */
export type AppStoreRequest = { kind: 'browse' } | { kind: 'themes' } | { kind: 'requests' } | { kind: 'link'; link: AppLink } | { kind: 'tab'; target: TabTarget } | { kind: 'chat'; chat: ChatPlace };

/** One opening of the store: what asked, and where the person was (null until the host has taken them there). */
export interface StoreVisit {
  readonly request: AppStoreRequest;
  /** The address to go back to; null while the host has not yet moved to the store. */
  readonly returnTo: string | null;
  /** The space the person was in, offered as where an app goes; null for none. */
  readonly fromNodeId: string | null;
}

let current: StoreVisit | null = null;
const listeners: Set<() => void> = new Set();

function set(next: StoreVisit | null): void {
  current = next;
  notifyEach(listeners, 'app-store');
}

/** Open the store on `request`; the host moves there and records where from. */
export const openAppStore = (request: AppStoreRequest): void => set({ request, returnTo: null, fromNodeId: null });

/** The host took the visit to the store from `returnTo`, where `fromNodeId` was on screen. */
export function arrived(visit: StoreVisit, returnTo: string, fromNodeId: string | null): void {
  if (current === visit) set({ request: visit.request, returnTo, fromNodeId });
}

export const closeAppStore = (): void => set(null);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return (): void => { listeners.delete(listener); };
}

export function useStoreVisit(): StoreVisit | null {
  return useSyncExternalStore(subscribe, (): StoreVisit | null => current, (): StoreVisit | null => null);
}
