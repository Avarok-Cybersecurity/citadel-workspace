/**
 * The three parameters a look has beyond its palette and its mode.
 *
 * `classic` is the app as it shipped before materials existed and writes nothing: every rule a
 * material adds is scoped to the other two, so classic cannot drift. `solid` is the refined layout
 * (floating sidebar, rounded sheet) with nothing see-through. `glass` is the same layout with
 * translucent chrome and floating layers; `strength` only means something there.
 */
export type Material = 'classic' | 'solid' | 'glass';
export type GlassStrength = 'celestial' | 'mist' | 'frost' | 'prism';

export const MATERIALS: readonly Material[] = ['classic', 'solid', 'glass'];
export const GLASS_STRENGTHS: readonly GlassStrength[] = ['celestial', 'mist', 'frost', 'prism'];

export interface AppearanceChoice {
  material: Material;
  strength: GlassStrength;
}

/**
 * Owner, 2026-12-10: "By default, let's use textured glass + mist." Then 2026-12-11, of Celestial:
 * "Yes, a new colour scheme, but, it too becomes the default so we have variety". Mist stays offered.
 */
export const DEFAULT_APPEARANCE: AppearanceChoice = { material: 'glass', strength: 'celestial' };
/** What a theme chosen before materials existed keeps: exactly what it had (the strength is unused by classic). */
export const LEGACY_APPEARANCE: AppearanceChoice = { material: 'classic', strength: 'mist' };

export function isMaterial(value: unknown): value is Material {
  return MATERIALS.some((m: Material): boolean => m === value);
}

export function isGlassStrength(value: unknown): value is GlassStrength {
  return GLASS_STRENGTHS.some((s: GlassStrength): boolean => s === value);
}
