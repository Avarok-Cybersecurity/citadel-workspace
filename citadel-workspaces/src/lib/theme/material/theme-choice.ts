/**
 * Who decides the look, and what "never chose" means. Pure.
 *
 * Three layers, each optional, later ones winning field by field:
 *
 *   1. nothing chosen           -> textured glass + Mist on the default palette
 *   2. the workspace's choice   -> its saved palette, and its saved material and strength
 *   3. this person's override   -> any of palette (a preset), material, strength; per device
 *
 * NEVER CHOSE vs CHOSE THE DEFAULT. A workspace that never chose has no `theme` in its metadata at
 * all. One that chose, even Avarok Purple, has a `theme`; if it was saved before materials existed
 * it carries no `appearance`, and it keeps exactly the look it had (classic), because a theme
 * somebody picked must not change under them. Saving from the theme manager writes `appearance`,
 * after which the workspace says what it wants in so many words.
 */
import type { WorkspaceTheme } from '../theme-types';
import { DEFAULT_APPEARANCE, LEGACY_APPEARANCE, isGlassStrength, isMaterial, type AppearanceChoice, type GlassStrength, type Material } from './material-types';

/** One person's override on one device. An absent field follows the workspace. */
export interface PersonalChoice {
  /** A preset's id. Custom palettes belong to a workspace and are not offered here. */
  palette?: string;
  material?: Material;
  strength?: GlassStrength;
}

export interface WorkspaceChoice {
  /** The palette in the workspace's metadata; null when it never saved one. */
  savedTheme: WorkspaceTheme | null;
  /** The material and strength saved beside it; null when the save predates materials. */
  appearance: AppearanceChoice | null;
}

export const NOTHING_CHOSEN: WorkspaceChoice = { savedTheme: null, appearance: null };

export function workspaceAppearance(workspace: WorkspaceChoice): AppearanceChoice {
  if (workspace.appearance !== null) return workspace.appearance;
  return workspace.savedTheme === null ? DEFAULT_APPEARANCE : LEGACY_APPEARANCE;
}

export function resolveAppearance(workspace: WorkspaceChoice, personal: PersonalChoice): AppearanceChoice {
  const base: AppearanceChoice = workspaceAppearance(workspace);
  return { material: personal.material ?? base.material, strength: personal.strength ?? base.strength };
}

export function resolveTheme(workspace: WorkspaceChoice, personal: PersonalChoice, presets: readonly WorkspaceTheme[], fallback: WorkspaceTheme): WorkspaceTheme {
  const own: WorkspaceTheme | undefined = personal.palette === undefined ? undefined : presets.find((t: WorkspaceTheme): boolean => t.id === personal.palette);
  return own ?? workspace.savedTheme ?? fallback;
}

export function overridesAnything(personal: PersonalChoice): boolean {
  return personal.palette !== undefined || personal.material !== undefined || personal.strength !== undefined;
}

/** Reads what was stored. Anything unrecognised is dropped field by field, never the whole choice. */
export function parsePersonalChoice(value: unknown): PersonalChoice {
  if (typeof value !== 'object' || value === null) return {};
  const { palette, material, strength } = value as Record<string, unknown>;
  const choice: PersonalChoice = {};
  if (typeof palette === 'string' && palette.length > 0) choice.palette = palette;
  if (isMaterial(material)) choice.material = material;
  if (isGlassStrength(strength)) choice.strength = strength;
  return choice;
}

export function parseAppearance(value: unknown): AppearanceChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const { material, strength } = value as Record<string, unknown>;
  return isMaterial(material) && isGlassStrength(strength) ? { material, strength } : null;
}
