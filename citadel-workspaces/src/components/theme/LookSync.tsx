import { useEffect, useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import { PRESET_THEMES, defaultTheme } from '@/lib/theme/presets';
import type { ThemeMode, WorkspaceTheme } from '@/lib/theme/theme-types';
import { applyThemeLook } from '@/lib/theme/material/apply-material';
import { rememberedWorkspaceChoice } from '@/lib/theme/material/boot-look';
import { deviceStorage, followOtherWindows, lookStore } from '@/lib/theme/material/browser-look';
import type { LookInputs } from '@/lib/theme/material/look-store';
import type { AppearanceChoice } from '@/lib/theme/material/material-types';
import { resolveAppearance, resolveTheme, type WorkspaceChoice } from '@/lib/theme/material/theme-choice';

export function useLookInputs(): LookInputs {
  return useSyncExternalStore(lookStore.subscribe, lookStore.get, lookStore.get);
}

/** The palette and the material this window should show, from everything that has a say. */
export function resolveLook(inputs: LookInputs, remembered: WorkspaceChoice): { theme: WorkspaceTheme; choice: AppearanceChoice } {
  const live: WorkspaceChoice = inputs.workspace ?? remembered;
  const workspace: WorkspaceChoice = {
    savedTheme: inputs.previewTheme ?? live.savedTheme,
    appearance: inputs.previewAppearance ?? live.appearance,
  };
  // A preview is of the WORKSPACE's look, so it is shown as the workspace would have it: an admin
  // trying Frost for everyone must see Frost even with their own override set to solid.
  const personal = inputs.previewTheme !== null || inputs.previewAppearance !== null ? {} : inputs.personal;
  return { theme: resolveTheme(workspace, personal, PRESET_THEMES, defaultTheme()), choice: resolveAppearance(workspace, personal) };
}

/**
 * The one painter. Mounted once, above every route, so the landing page and the sign-in screens
 * follow a light/dark change exactly as the workspace does.
 */
export function LookSync(): null {
  const inputs: LookInputs = useLookInputs();
  const { resolvedTheme } = useTheme();
  const mode: ThemeMode = resolvedTheme === 'light' ? 'light' : 'dark';

  useEffect(() => {
    const { theme, choice } = resolveLook(inputs, rememberedWorkspaceChoice(deviceStorage()));
    applyThemeLook(theme, mode, choice);
  }, [inputs, mode]);

  useEffect(() => followOtherWindows(window), []);
  return null;
}
