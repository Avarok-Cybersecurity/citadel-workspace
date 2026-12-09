import { dbGet, dbPut } from '@/lib/storage-utils';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';

/** The onboarding record's home in the browser: IndexedDB's key-value store (storage-utils.ts). */
export const BROWSER_ONBOARDING_STORE: OnboardingStoreIO = {
  get: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key),
  put: (key: string, value: unknown): Promise<void> => dbPut('keyValue', key, value),
};
