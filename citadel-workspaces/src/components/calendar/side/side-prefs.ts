/** Whether the member put the Calendar's column away (calendar-side-store.ts), kept on this device. */
import { dbGet, dbPut } from '@/lib/storage-utils';

export interface SidePrefs {
  /** Null when this device never said. */
  readonly readPutAway: () => Promise<boolean | null>;
  readonly writePutAway: (putAway: boolean) => Promise<void>;
}

export const SIDE_PUT_AWAY_KEY: string = 'calendar.side.putAway';

export function deviceSidePrefs(): SidePrefs {
  return {
    readPutAway: async (): Promise<boolean | null> => {
      const held: unknown = await dbGet<unknown>('keyValue', SIDE_PUT_AWAY_KEY);
      return typeof held === 'boolean' ? held : null;
    },
    writePutAway: (putAway: boolean): Promise<void> => dbPut('keyValue', SIDE_PUT_AWAY_KEY, putAway),
  };
}
