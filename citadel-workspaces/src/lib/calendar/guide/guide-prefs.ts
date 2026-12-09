/**
 * Whether the guide row is folded away on this device. Kept per device, not per account: a phone
 * and a desktop are used differently, and the row is about the screen in front of the member.
 * Stored in the app's IndexedDB key-value store, as every browser setting is.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';

export interface GuidePrefs {
  /** Null when this device never said. */
  readonly readMinimised: () => Promise<boolean | null>;
  readonly writeMinimised: (minimised: boolean) => Promise<void>;
}

export const GUIDE_MINIMISED_KEY: string = 'calendar.guide.minimised';

export function deviceGuidePrefs(): GuidePrefs {
  return {
    readMinimised: async (): Promise<boolean | null> => {
      const held: unknown = await dbGet<unknown>('keyValue', GUIDE_MINIMISED_KEY);
      return typeof held === 'boolean' ? held : null;
    },
    writeMinimised: (minimised: boolean): Promise<void> => dbPut('keyValue', GUIDE_MINIMISED_KEY, minimised),
  };
}
