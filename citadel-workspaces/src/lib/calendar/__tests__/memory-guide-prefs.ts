/** The guide row's folded setting held in memory, for tests that mount the Calendar without IndexedDB. */
import type { GuidePrefs } from '../guide/guide-prefs';

/** `held`: what this "device" already said; null for a device that never said. */
export function memoryGuidePrefs(held: boolean | null): GuidePrefs & { readonly written: boolean[] } {
  let value: boolean | null = held;
  const written: boolean[] = [];
  return {
    written,
    readMinimised: (): Promise<boolean | null> => Promise.resolve(value),
    writeMinimised: (minimised: boolean): Promise<void> => { value = minimised; written.push(minimised); return Promise.resolve(); },
  };
}
