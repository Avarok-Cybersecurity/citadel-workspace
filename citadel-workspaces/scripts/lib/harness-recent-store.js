/**
 * The recent-documents store as a harness page uses it: the production store (lib/chat/recent)
 * over a LocalDB kept in sessionStorage, which stands in for the agent. It outlives a reload of
 * the page, as the agent's LocalDB outlives a sign-out, while everything the page held does not.
 * `window.recentWrites` counts the writes, so a check can wait for one to land.
 */
import { chatRecentStore } from '@/lib/chat/recent/recent-store';
import { webLocks } from '@/lib/storage/web-locks';

const PREFIX = 'harness-localdb:';
const toText = (bytes) => btoa(String.fromCharCode(...bytes));
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const sessionLocalDb = {
  get: async (cid, key) => {
    const text = sessionStorage.getItem(`${PREFIX}${cid}:${key}`);
    if (text === null) throw new Error('Key not found');
    return { value: toBytes(text) };
  },
  set: async (cid, key, value) => {
    sessionStorage.setItem(`${PREFIX}${cid}:${key}`, toText(value));
    window.recentWrites = (window.recentWrites ?? 0) + 1;
  },
};

export const harnessRecentStore = chatRecentStore({ db: sessionLocalDb, locks: webLocks(), now: () => Date.now() });
