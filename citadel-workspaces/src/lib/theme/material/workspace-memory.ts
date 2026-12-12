/**
 * The last workspace choice seen on this device, so that between a reload and the workspace's
 * metadata arriving the look is resolved from what the workspace asked for last time, not from the
 * default. Kept by the workspace provider; read by the painter.
 */
import type { WorkspaceTheme } from '../theme-types';
import { validateTheme } from '../theme-serialization';
import type { KeyValueStore } from './personal-choice-store';
import { NOTHING_CHOSEN, parseAppearance, type WorkspaceChoice } from './theme-choice';

export const WORKSPACE_CHOICE_KEY: 'citadel:look-workspace' = 'citadel:look-workspace';

export function rememberWorkspaceChoice(store: KeyValueStore, workspace: WorkspaceChoice): void {
  try {
    if (workspace.savedTheme === null) store.removeItem(WORKSPACE_CHOICE_KEY);
    else store.setItem(WORKSPACE_CHOICE_KEY, JSON.stringify({ theme: workspace.savedTheme, appearance: workspace.appearance }));
  } catch {
    // Not remembered: until the metadata arrives next time, the look is resolved without it.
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
