/**
 * The look before the first paint the bundle makes, so a reload never shows one theme and then
 * another. main.tsx calls this beside applyAppearanceSettings, before React renders.
 *
 * What it knows at that moment is only what this device remembers: the person's own override, the
 * light/dark preference, and the last workspace choice seen (kept here by rememberWorkspaceChoice
 * each time the workspace's metadata arrives). With nothing remembered it is the product default.
 */
import { DEFAULT_COLOR_MODE } from '@/lib/first-paint-defaults';
import { PRESET_THEMES, defaultTheme } from '../presets';
import type { ThemeMode, WorkspaceTheme } from '../theme-types';
import { validateTheme } from '../theme-serialization';
import { applyThemeLook } from './apply-material';
import type { DerivedLook } from './derive-material';
import { loadPersonalChoice, type KeyValueStore } from './personal-choice-store';
import { NOTHING_CHOSEN, parseAppearance, resolveAppearance, resolveTheme, type WorkspaceChoice } from './theme-choice';

export const WORKSPACE_CHOICE_KEY: 'citadel:look-workspace' = 'citadel:look-workspace';
/** next-themes' key (App.tsx): 'light', 'dark' or 'system'. */
export const COLOR_MODE_KEY: 'citadel:theme' = 'citadel:theme';

export function rememberWorkspaceChoice(store: KeyValueStore, workspace: WorkspaceChoice): void {
  try {
    if (workspace.savedTheme === null) store.removeItem(WORKSPACE_CHOICE_KEY);
    else store.setItem(WORKSPACE_CHOICE_KEY, JSON.stringify({ theme: workspace.savedTheme, appearance: workspace.appearance }));
  } catch {
    // Not remembered: the next load paints the default first and the workspace's look a moment later.
  }
}

export function rememberedWorkspaceChoice(store: KeyValueStore): WorkspaceChoice {
  try {
    const raw: string | null = store.getItem(WORKSPACE_CHOICE_KEY);
    if (raw === null) return NOTHING_CHOSEN;
    const { theme, appearance } = JSON.parse(raw) as { theme?: unknown; appearance?: unknown };
    const savedTheme: WorkspaceTheme | null = validateTheme(theme);
    return savedTheme === null ? NOTHING_CHOSEN : { savedTheme, appearance: parseAppearance(appearance) };
  } catch {
    return NOTHING_CHOSEN;
  }
}

export function bootMode(store: KeyValueStore, systemPrefersDark: boolean): ThemeMode {
  let stored: string | null = null;
  try { stored = store.getItem(COLOR_MODE_KEY); } catch { stored = null; }
  if (stored === 'light' || stored === 'dark') return stored;
  if (stored === 'system') return systemPrefersDark ? 'dark' : 'light';
  return DEFAULT_COLOR_MODE;
}

export function bootLook(store: KeyValueStore, systemPrefersDark: boolean, target: HTMLElement | null): DerivedLook {
  const workspace: WorkspaceChoice = rememberedWorkspaceChoice(store);
  const personal = loadPersonalChoice(store);
  const theme: WorkspaceTheme = resolveTheme(workspace, personal, PRESET_THEMES, defaultTheme());
  return applyThemeLook(theme, bootMode(store, systemPrefersDark), resolveAppearance(workspace, personal), target);
}
