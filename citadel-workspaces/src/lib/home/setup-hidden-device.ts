/**
 * The hidden setup list as this browser keeps it: the keyValue store, where every per-account
 * record of the page lives.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';
import { setupListChoiceOver, type SetupListChoice } from './setup-hidden';

export const deviceSetupListChoice: SetupListChoice = setupListChoiceOver({
  read: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key),
  write: (key: string): Promise<void> => dbPut('keyValue', key, true),
});
