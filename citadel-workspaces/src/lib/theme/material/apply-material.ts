/**
 * Writes a derived look onto the document: the palette's tokens, the material's variables, and the
 * two attributes styles/material.css keys on. The only DOM writer for a look; everything above it
 * is pure.
 */
import type { ThemeMode, WorkspaceTheme } from '../theme-types';
import { applyTheme } from '../apply-theme';
import { toCssValue } from '../hsl';
import { syncThemeColorMeta } from '../theme-color-meta';
import { deriveLook, type DerivedLook } from './derive-material';
import { MATERIAL_VAR_NAMES, groundBase, materialCssVars } from './material-css';
import type { AppearanceChoice } from './material-types';

/** The opaque colour under the top bar, for the browser's own chrome (theme-color-meta.ts reads it). */
export const CHROME_COLOR_VAR: '--m-chrome-color' = '--m-chrome-color';

function root(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.documentElement;
}

export function applyLook(look: DerivedLook, target: HTMLElement | null = root()): void {
  if (!target) return;
  const vars: Record<string, string> = materialCssVars(look);
  for (const name of MATERIAL_VAR_NAMES) {
    const value: string | undefined = vars[name];
    if (value === undefined) target.style.removeProperty(name);
    else target.style.setProperty(name, value);
  }
  target.dataset.material = look.choice.material;
  if (look.tokens?.material === 'glass') target.dataset.glass = look.tokens.strength;
  else delete target.dataset.glass;

  const spec = look.tokens?.spec ?? null;
  if (look.tokens === null) target.style.removeProperty(CHROME_COLOR_VAR);
  else target.style.setProperty(CHROME_COLOR_VAR, toCssValue(spec === null ? look.palette.input : groundBase(look.tokens.hue, spec)));
  syncThemeColorMeta(target);
}

export function clearLook(target: HTMLElement | null = root()): void {
  if (!target) return;
  for (const name of MATERIAL_VAR_NAMES) target.style.removeProperty(name);
  target.style.removeProperty(CHROME_COLOR_VAR);
  delete target.dataset.material;
  delete target.dataset.glass;
  syncThemeColorMeta(target);
}

/** Palette and material together, in the order that leaves no frame with one and not the other. */
export function applyThemeLook(theme: WorkspaceTheme, mode: ThemeMode, choice: AppearanceChoice, target: HTMLElement | null = root()): DerivedLook {
  const look: DerivedLook = deriveLook(mode === 'dark' ? theme.dark : theme.light, mode, choice);
  const painted: WorkspaceTheme = mode === 'dark' ? { ...theme, dark: look.palette } : { ...theme, light: look.palette };
  applyTheme(painted, mode, target);
  applyLook(look, target);
  return look;
}
