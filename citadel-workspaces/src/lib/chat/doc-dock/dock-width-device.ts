/**
 * The docked conversation's width as this browser keeps it: the device's keyValue store, where
 * every per-device record of the page lives (lib/dev-mode-device.ts beside it). Not per account.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';
import { createDockWidthPreference, type DockWidthPreference } from './dock-width-preference';

const KEY: string = 'device:doc-dock-width';

export const dockWidthPreference: DockWidthPreference = createDockWidthPreference({
  read: (): Promise<unknown> => dbGet<unknown>('keyValue', KEY),
  write: (width: number): Promise<void> => dbPut('keyValue', KEY, width),
});
