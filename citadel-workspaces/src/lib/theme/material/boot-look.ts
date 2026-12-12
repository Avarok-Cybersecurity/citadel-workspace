/**
 * The look before the first paint the bundle makes, so a reload never shows one theme and then
 * another. main.tsx reaches this through boot-device-look.ts, before React renders.
 *
 * It paints, it does not derive: the pair of snapshots this device painted last (kept by
 * look-painter.ts each time a look is derived), or the default pair compiled into the bundle for a
 * device that has painted nothing else. The derivation rules are not loaded to do it.
 */
import { DEFAULT_COLOR_MODE } from '@/lib/first-paint-defaults';
import type { ThemeMode } from '../theme-types';
import { DEFAULT_SNAPSHOTS } from './default-snapshots';
import { COLOR_MODE_KEY, paintSnapshot, rememberedPainted, type LookSnapshot } from './look-snapshot';
import type { KeyValueStore } from './personal-choice-store';

export function bootMode(store: KeyValueStore, systemPrefersDark: boolean): ThemeMode {
  let stored: string | null = null;
  try { stored = store.getItem(COLOR_MODE_KEY); } catch { stored = null; }
  if (stored === 'light' || stored === 'dark') return stored;
  if (stored === 'system') return systemPrefersDark ? 'dark' : 'light';
  return DEFAULT_COLOR_MODE;
}

/** What to paint for `mode` with the rules not loaded: the last look painted here, else the default. */
export function snapshotWithoutRules(store: KeyValueStore, mode: ThemeMode): LookSnapshot {
  return (rememberedPainted(store) ?? DEFAULT_SNAPSHOTS)[mode];
}

export function bootLook(store: KeyValueStore, systemPrefersDark: boolean, target: HTMLElement | null): LookSnapshot {
  const snapshot: LookSnapshot = snapshotWithoutRules(store, bootMode(store, systemPrefersDark));
  paintSnapshot(snapshot, target);
  return snapshot;
}
