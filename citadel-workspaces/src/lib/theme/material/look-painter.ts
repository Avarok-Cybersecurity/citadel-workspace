/**
 * The large half of the look, loaded on demand: resolve who chose what, derive the look by the
 * rules, paint it, and leave both modes' snapshots on the device for the next boot.
 *
 * components/theme/LookSync.tsx imports this dynamically, and only when the look in effect is not
 * the default, so someone who never chose a theme never downloads the rules.
 */
import { PRESET_THEMES, defaultTheme } from '../presets';
import type { ThemeMode, WorkspaceTheme } from '../theme-types';
import { snapshotsOf } from './apply-material';
import { paintSnapshot, rememberPainted, type LookSnapshots } from './look-snapshot';
import type { LookInputs } from './look-store';
import type { AppearanceChoice } from './material-types';
import type { KeyValueStore } from './personal-choice-store';
import { resolveAppearance, resolveTheme, type WorkspaceChoice } from './theme-choice';
import { rememberedWorkspaceChoice } from './workspace-memory';
import type { PersonalChoice } from '@/lib/theme/material/theme-choice';

/** The palette and the material this window should show, from everything that has a say. */
export function resolveLook(inputs: LookInputs, remembered: WorkspaceChoice): { theme: WorkspaceTheme; choice: AppearanceChoice } {
  const live: WorkspaceChoice = inputs.workspace ?? remembered;
  const workspace: WorkspaceChoice = {
    savedTheme: inputs.previewTheme ?? live.savedTheme,
    appearance: inputs.previewAppearance ?? live.appearance,
  };
  // A preview is of the WORKSPACE's look, so it is shown as the workspace would have it: an admin
  // trying Frost for everyone must see Frost even with their own override set to solid.
  const personal: PersonalChoice = inputs.previewTheme !== null || inputs.previewAppearance !== null ? {} : inputs.personal;
  return { theme: resolveTheme(workspace, personal, PRESET_THEMES, defaultTheme()), choice: resolveAppearance(workspace, personal) };
}

export function paintResolvedLook(inputs: LookInputs, mode: ThemeMode, store: KeyValueStore, target: HTMLElement | null): LookSnapshots {
  const { theme, choice } = resolveLook(inputs, rememberedWorkspaceChoice(store));
  const snapshots: LookSnapshots = snapshotsOf(theme, choice);
  paintSnapshot(snapshots[mode], target);
  // A preview is not what the next boot should paint: only a look somebody settled on is remembered.
  if (inputs.previewTheme === null && inputs.previewAppearance === null) rememberPainted(store, snapshots);
  return snapshots;
}
