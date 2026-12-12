/**
 * Where one person's override lives: this device's local storage, like light/dark beside it.
 * The store is passed in, so the rules above it are tested without a browser.
 */
import { parsePersonalChoice, type PersonalChoice } from './theme-choice';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const PERSONAL_CHOICE_KEY: 'citadel:look' = 'citadel:look';
/** Fired on this window after a save, since `storage` events only reach other windows. */
export const PERSONAL_CHOICE_EVENT: 'citadel:look-changed' = 'citadel:look-changed';

export function loadPersonalChoice(store: KeyValueStore): PersonalChoice {
  try {
    const raw: string | null = store.getItem(PERSONAL_CHOICE_KEY);
    return raw === null ? {} : parsePersonalChoice(JSON.parse(raw));
  } catch {
    // Private mode, or a value something else wrote: following the workspace is the safe reading.
    return {};
  }
}

/** Returns false when the device refused to keep it; the choice still applies to this session. */
export function savePersonalChoice(store: KeyValueStore, choice: PersonalChoice): boolean {
  try {
    if (Object.keys(choice).length === 0) store.removeItem(PERSONAL_CHOICE_KEY);
    else store.setItem(PERSONAL_CHOICE_KEY, JSON.stringify(choice));
    return true;
  } catch {
    return false;
  }
}
