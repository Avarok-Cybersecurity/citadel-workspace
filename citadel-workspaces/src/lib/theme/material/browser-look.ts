/**
 * This window's look store, bound to the browser's storage. The one module that reaches for
 * `localStorage`; rules and tests take a store as an argument instead.
 */
import { createLookStore, type LookStore } from './look-store';
import { loadPersonalChoice, savePersonalChoice, PERSONAL_CHOICE_KEY, type KeyValueStore } from './personal-choice-store';
import type { PersonalChoice } from './theme-choice';

const NO_STORAGE: KeyValueStore = { getItem: (): null => null, setItem: (): void => undefined, removeItem: (): void => undefined };

export function deviceStorage(): KeyValueStore {
  try {
    return typeof localStorage === 'undefined' ? NO_STORAGE : localStorage;
  } catch {
    // Storage blocked outright (some private modes throw on access): nothing is remembered.
    return NO_STORAGE;
  }
}

export const lookStore: LookStore = createLookStore({ workspace: null, previewTheme: null, previewAppearance: null, personal: loadPersonalChoice(deviceStorage()) });

/** Applies to this window at once; `false` means the device would not keep it for next time. */
export function setPersonalChoice(choice: PersonalChoice): boolean {
  lookStore.set({ personal: choice });
  return savePersonalChoice(deviceStorage(), choice);
}

/** Another window changed the override: follow it, as light/dark already does. */
export function followOtherWindows(target: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key === PERSONAL_CHOICE_KEY) lookStore.set({ personal: loadPersonalChoice(deviceStorage()) });
  };
  target.addEventListener('storage', onStorage);
  return (): void => target.removeEventListener('storage', onStorage);
}
