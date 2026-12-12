import { useEffect, useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import type { ThemeMode } from '@/lib/theme/theme-types';
import { snapshotWithoutRules } from '@/lib/theme/material/boot-look';
import { deviceStorage, followOtherWindows, lookStore } from '@/lib/theme/material/browser-look';
import { DEFAULT_SNAPSHOTS } from '@/lib/theme/material/default-snapshots';
import { paintSnapshot, rememberPainted } from '@/lib/theme/material/look-snapshot';
import type { LookInputs } from '@/lib/theme/material/look-store';
import type { KeyValueStore } from '@/lib/theme/material/personal-choice-store';
import { overridesAnything } from '@/lib/theme/material/theme-choice';

type Painter = typeof import('@/lib/theme/material/look-painter');
/** The rules, once loaded: after that a change of look is painted in the same frame as the click. */
let painter: Painter | null = null;
/** Mirrors workspace-memory.ts's key, which must not be imported here: it brings the rules' side with it. */
const WORKSPACE_MEMORY_KEY: string = 'citadel:look-workspace';

export function useLookInputs(): LookInputs {
  return useSyncExternalStore(lookStore.subscribe, lookStore.get, lookStore.get);
}

/**
 * True when nobody with a say has said anything: no workspace choice live or remembered, no preview,
 * no override. That look is the default, whose snapshots are compiled in, so the rules stay unloaded.
 */
export function nothingChosen(inputs: LookInputs, store: KeyValueStore): boolean {
  if (inputs.previewTheme !== null || inputs.previewAppearance !== null || overridesAnything(inputs.personal)) return false;
  if (inputs.workspace !== null) return inputs.workspace.savedTheme === null && inputs.workspace.appearance === null;
  try { return store.getItem(WORKSPACE_MEMORY_KEY) === null; } catch { return true; }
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
    const store: KeyValueStore = deviceStorage();
    const target: HTMLElement = document.documentElement;
    if (nothingChosen(inputs, store)) {
      paintSnapshot(DEFAULT_SNAPSHOTS[mode], target);
      rememberPainted(store, null);
      return undefined;
    }
    if (painter !== null) {
      painter.paintResolvedLook(inputs, mode, store, target);
      return undefined;
    }
    // Until the rules arrive, what the device last painted for this mode: the same thing boot
    // painted, so nothing moves; a first change of mode shows the remembered look for it at once.
    paintSnapshot(snapshotWithoutRules(store, mode), target);
    let superseded: boolean = false;
    void import('@/lib/theme/material/look-painter').then((loaded: Painter): void => {
      painter = loaded;
      if (!superseded) loaded.paintResolvedLook(inputs, mode, store, target);
    });
    return (): void => { superseded = true; };
  }, [inputs, mode]);

  useEffect(() => followOtherWindows(window), []);
  return null;
}
