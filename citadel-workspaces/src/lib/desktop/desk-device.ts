/** The browser's desktop store: IndexedDB through the device-record seam, Web Locks for the turns, the wall clock for which space was used last. */
import { desktopsKey, desktopsKeys, localRecordGet, localRecordPut, startBarKey } from '@/lib/document-replica-cache';
import { webLocks } from '@/lib/storage/web-locks';
import { errorLog } from '@/lib/debug-config';
import { deskStore, type DeskStore } from './desk-store';

export const deviceDeskStore: DeskStore = deskStore({
  records: { keyOf: desktopsKey, barKeyOf: startBarKey, keys: desktopsKeys, get: localRecordGet, put: localRecordPut },
  locks: webLocks(),
  now: Date.now,
  report: (error: unknown): void => errorLog('Desktop', 'the desktops kept on this device could not be read, so they start again', error),
});
