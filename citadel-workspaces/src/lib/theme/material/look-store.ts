/**
 * What the look is being decided from, right now, in this window. Framework-free, so the provider
 * that knows the workspace, the settings page that edits the choice and the one component that
 * paints (components/theme/LookSync.tsx) meet here instead of in each other.
 *
 * `workspace` is null until a workspace's metadata has been read in this window; until then the
 * painter uses what the device remembers, which is what was painted before the bundle ran.
 */
import { notifyEach } from '@/lib/notify-listeners';
import type { WorkspaceTheme } from '../theme-types';
import type { AppearanceChoice } from './material-types';
import type { PersonalChoice, WorkspaceChoice } from './theme-choice';

export interface LookInputs {
  workspace: WorkspaceChoice | null;
  /** A palette being tried in the workspace's theme editor, not yet saved. */
  previewTheme: WorkspaceTheme | null;
  /** A material and strength being tried for the workspace, not yet saved. */
  previewAppearance: AppearanceChoice | null;
  personal: PersonalChoice;
}

export interface LookStore {
  get(): LookInputs;
  set(patch: Partial<LookInputs>): void;
  subscribe(listener: () => void): () => void;
}

export function createLookStore(initial: LookInputs): LookStore {
  let state: LookInputs = initial;
  const listeners: Set<() => void> = new Set();
  return {
    get: (): LookInputs => state,
    set: (patch: Partial<LookInputs>): void => {
      state = { ...state, ...patch };
      notifyEach(listeners, 'look store');
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
  };
}
