/**
 * The tab memory as a harness page uses it: the production store (lib/chat/tab-memory). With
 * `?tabs=kept` it is the app's own, over this browser's IndexedDB and Web Locks, so a reload or a
 * second page of the same context finds what was left open, as the app does. Without it, the
 * record is kept in the page only, so a reload starts with no tabs, as after signing out; the
 * checks that reload to stand for a sign-out read on as they did.
 */
import { tabMemoryStore } from '@/lib/chat/tab-memory/tab-memory-store';
import { deviceTabMemory } from '@/lib/chat/tab-memory/tab-memory-device';
import { webLocks } from '@/lib/storage/web-locks';

const records = new Map();
const pageTabMemory = tabMemoryStore({
  records: {
    keyOf: (account) => `harness-tabs:${account.toString()}`,
    keys: async () => [...records.keys()],
    get: async (key) => records.get(key),
    put: async (key, value) => { records.set(key, structuredClone(value)); },
  },
  locks: webLocks(),
  now: () => Date.now(),
  report: (error) => { throw error; },
});

export const harnessTabMemory = new URLSearchParams(location.search).get('tabs') === 'kept' ? deviceTabMemory : pageTabMemory;
