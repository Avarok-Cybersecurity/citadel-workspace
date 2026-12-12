/**
 * The browser's tab memory: IndexedDB through the device-record seam, the Web Locks API for the
 * turns two windows take, and the wall clock for which conversation was changed last.
 */
import { chatTabsKey, chatTabsKeys, localRecordGet, localRecordPut } from '@/lib/document-replica-cache';
import { webLocks } from '@/lib/storage/web-locks';
import { errorLog } from '@/lib/debug-config';
import { tabMemoryStore, type TabMemoryStore } from './tab-memory-store';

export const deviceTabMemory: TabMemoryStore = tabMemoryStore({
  records: { keyOf: chatTabsKey, keys: chatTabsKeys, get: localRecordGet, put: localRecordPut },
  locks: webLocks(),
  now: Date.now,
  report: (error: unknown): void => errorLog('TabMemory', 'the open tabs kept on this device could not be read, so they start again', error),
});
