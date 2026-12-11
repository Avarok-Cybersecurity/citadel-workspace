/**
 * A look as it is painted: two attributes and a set of custom properties, for one mode.
 *
 * This is the small half of the look. Deriving a look from a palette (derive-material.ts and what
 * it draws on) is several kilobytes that only someone with a look other than the default needs,
 * and only when it changes; what every page load needs is to put a known set of declarations on
 * <html> before the first paint. So the rules produce snapshots, the device remembers the last
 * pair it painted, and boot paints from that, with the default pair compiled in
 * (default-snapshots.ts). Nothing here knows a palette or a rule.
 */
import type { ThemeMode } from '../theme-types';
import { syncThemeColorMeta } from '../theme-color-meta';
import type { GlassStrength, Material } from './material-types';
import { isGlassStrength, isMaterial } from './material-types';
import type { KeyValueStore } from './personal-choice-store';

export interface LookSnapshot {
  material: Material;
  /** Set only while the material is glass. */
  glass: GlassStrength | null;
  /** Every palette token and material variable, as written onto the document. */
  vars: Record<string, string>;
}

export type LookSnapshots = Record<ThemeMode, LookSnapshot>;

export const PAINTED_KEY: 'citadel:look-painted' = 'citadel:look-painted';
/** next-themes' key (App.tsx): 'light', 'dark' or 'system'. */
export const COLOR_MODE_KEY: 'citadel:theme' = 'citadel:theme';
const MATERIAL_PREFIX: string = '--m-';

export function paintSnapshot(snapshot: LookSnapshot, target: HTMLElement | null): void {
  if (!target) return;
  // A look that sets fewer material variables than the last one (classic sets none) must not
  // inherit the rest: whatever is on the element and not in this snapshot goes.
  const stale: string[] = [];
  for (let i: number = 0; i < target.style.length; i += 1) {
    const name: string = target.style.item(i);
    if (name.startsWith(MATERIAL_PREFIX) && !(name in snapshot.vars)) stale.push(name);
  }
  for (const name of stale) target.style.removeProperty(name);
  for (const [name, value] of Object.entries(snapshot.vars)) target.style.setProperty(name, value);
  target.dataset.material = snapshot.material;
  if (snapshot.glass === null) delete target.dataset.glass;
  else target.dataset.glass = snapshot.glass;
  syncThemeColorMeta(target);
}

function parseSnapshot(value: unknown): LookSnapshot | null {
  if (typeof value !== 'object' || value === null) return null;
  const { material, glass, vars } = value as Record<string, unknown>;
  if (!isMaterial(material) || typeof vars !== 'object' || vars === null) return null;
  const entries: [string, unknown][] = Object.entries(vars);
  if (!entries.every(([name, v]: [string, unknown]): boolean => name.startsWith('--') && typeof v === 'string')) return null;
  return { material, glass: isGlassStrength(glass) ? glass : null, vars: vars as Record<string, string> };
}

export function rememberPainted(store: KeyValueStore, snapshots: LookSnapshots | null): void {
  try {
    if (snapshots === null) store.removeItem(PAINTED_KEY);
    else store.setItem(PAINTED_KEY, JSON.stringify(snapshots));
  } catch {
    // Not remembered: the next load paints the default first and this look a moment later.
  }
}

export function rememberedPainted(store: KeyValueStore): LookSnapshots | null {
  try {
    const raw: string | null = store.getItem(PAINTED_KEY);
    if (raw === null) return null;
    const { light, dark } = JSON.parse(raw) as { light?: unknown; dark?: unknown };
    const l: LookSnapshot | null = parseSnapshot(light);
    const d: LookSnapshot | null = parseSnapshot(dark);
    return l !== null && d !== null ? { light: l, dark: d } : null;
  } catch {
    return null;
  }
}
