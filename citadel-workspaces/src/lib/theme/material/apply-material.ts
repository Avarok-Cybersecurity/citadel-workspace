/**
 * A derived look, as the snapshot that is painted (look-snapshot.ts): the palette's tokens, the
 * material's variables and the two attributes styles/material.css keys on. The bridge from the
 * rules to the document; the rules above it are pure, and the painting below it knows no rule.
 */
import type { ThemeMode, WorkspaceTheme } from '../theme-types';
import { paletteToCssVars } from '../apply-theme';
import { toCssValue } from '../hsl';
import { deriveLook, type DerivedLook } from './derive-material';
import { paintSnapshot, type LookSnapshot, type LookSnapshots } from './look-snapshot';
import { groundBase, materialCssVars } from './material-css';
import type { AppearanceChoice } from './material-types';

/** The opaque colour under the top bar, for the browser's own chrome (theme-color-meta.ts reads it). */
export const CHROME_COLOR_VAR: '--m-chrome-color' = '--m-chrome-color';

function root(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.documentElement;
}

export function snapshotOf(look: DerivedLook, radiusRem: number): LookSnapshot {
  const vars: Record<string, string> = { ...paletteToCssVars(look.palette), '--radius': `${radiusRem}rem`, ...materialCssVars(look) };
  if (look.tokens !== null) vars[CHROME_COLOR_VAR] = toCssValue(look.tokens.spec === null ? look.palette.input : groundBase(look.tokens.hue, look.tokens.spec));
  return { material: look.choice.material, glass: look.tokens?.material === 'glass' ? look.tokens.strength : null, vars };
}

export function lookOf(theme: WorkspaceTheme, mode: ThemeMode, choice: AppearanceChoice): DerivedLook {
  return deriveLook(mode === 'dark' ? theme.dark : theme.light, mode, choice);
}

/** Both modes of one look, which is what the device remembers so a reload in either mode paints at once. */
export function snapshotsOf(theme: WorkspaceTheme, choice: AppearanceChoice): LookSnapshots {
  return { light: snapshotOf(lookOf(theme, 'light', choice), theme.radius), dark: snapshotOf(lookOf(theme, 'dark', choice), theme.radius) };
}

/** Derive and paint in one step. */
export function applyThemeLook(theme: WorkspaceTheme, mode: ThemeMode, choice: AppearanceChoice, target: HTMLElement | null = root()): DerivedLook {
  const look: DerivedLook = lookOf(theme, mode, choice);
  paintSnapshot(snapshotOf(look, theme.radius), target);
  return look;
}
