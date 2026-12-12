import type { HslColor, ThemePalette } from './theme-types';
import { controlBorderFor } from './palette-contrast';

/**
 * Celestial: the default palette since 2026-12-11 (owner: "a new colour scheme, but, it too becomes
 * the default so we have variety"). Its colours only: Citadel keeps its own name, mark and words.
 *
 * Transcribed from the approved design's colour tokens rather than built from a seed, because its
 * identity is in values a seed would derive away: near-neutral grounds (#050506 at night, #EAEBE9
 * by day), one purple (#5B3FA6) for the single filled action, lavender (#A58FF0) as accent text on
 * dark, and glacier blue as a second colour for links, read ticks and focus (#7DD3FC / #0B6FA8).
 *
 * The surfaces are what the design's glass panes come to when they are made opaque: the sheet,
 * cards and wells the design draws translucent over its ground are drawn here as their solid
 * equivalents, because the app reads and writes on opaque surfaces (styles/material.css).
 */

const INK_DARK: HslColor = { h: 240, s: 9, l: 2 };
const PAPER: HslColor = { h: 90, s: 5, l: 92 };
const WHITE: HslColor = { h: 0, s: 0, l: 100 };
const PURPLE: HslColor = { h: 256, s: 45, l: 45 };
/**
 * The purple as a dark-mode fill: 54%, not the design's 45%. A selected chip or card filled with it
 * must clear 3:1 on the page (WCAG 1.4.11; owner, 2026-11-25): 45% is 2.52:1 on the sheet, 54% is
 * 3.39 (3.27 on a card), and white text on it stays 5.60:1.
 */
const PURPLE_FILL_DARK: HslColor = { h: 256, s: 45, l: 54 };

const darkSurfaces = {
  background: { h: 240, s: 11, l: 7 },
  card: { h: 240, s: 13, l: 9 },
  surface: { h: 240, s: 10, l: 14 },
} as const satisfies Record<string, HslColor>;

const lightSurfaces = {
  background: { h: 0, s: 0, l: 97 },
  card: WHITE,
  surface: PAPER,
} as const satisfies Record<string, HslColor>;

const DARK_ACCENT: HslColor = { h: 254, s: 76, l: 75 };
const GLACIER: HslColor = { h: 199, s: 95, l: 74 };
const GLACIER_DEEP: HslColor = { h: 202, s: 88, l: 35 };

export const CELESTIAL_DARK: ThemePalette = {
  ...darkSurfaces,
  foreground: PAPER,
  cardForeground: PAPER,
  popover: { h: 240, s: 15, l: 9 },
  popoverForeground: PAPER,
  surfaceForeground: PAPER,

  primary: PURPLE_FILL_DARK,
  primaryForeground: WHITE,
  primaryAccent: DARK_ACCENT,
  link: GLACIER,

  secondary: darkSurfaces.card,
  secondaryForeground: PAPER,
  muted: darkSurfaces.card,
  mutedForeground: { h: 220, s: 7, l: 67 },
  accent: darkSurfaces.surface,
  accentForeground: PAPER,

  destructive: { h: 2, s: 62, l: 44 },
  destructiveForeground: WHITE,
  destructiveEmphasis: { h: 1, s: 83, l: 70 },
  success: { h: 133, s: 51, l: 77 },
  successForeground: INK_DARK,
  warning: { h: 42, s: 86, l: 63 },
  warningForeground: INK_DARK,

  border: { h: 240, s: 11, l: 16 },
  input: { h: 240, s: 13, l: 5 },
  ring: GLACIER,
  controlBorder: controlBorderFor(DARK_ACCENT, Object.values(darkSurfaces)),
};

export const CELESTIAL_LIGHT: ThemePalette = {
  ...lightSurfaces,
  foreground: INK_DARK,
  cardForeground: INK_DARK,
  popover: WHITE,
  popoverForeground: INK_DARK,
  surfaceForeground: INK_DARK,

  primary: PURPLE,
  primaryForeground: WHITE,
  primaryAccent: PURPLE,
  link: GLACIER_DEEP,

  secondary: lightSurfaces.surface,
  secondaryForeground: INK_DARK,
  muted: lightSurfaces.surface,
  mutedForeground: { h: 220, s: 6, l: 38 },
  accent: lightSurfaces.surface,
  accentForeground: INK_DARK,

  destructive: { h: 2, s: 62, l: 44 },
  destructiveForeground: WHITE,
  // Darker than the fill: as text it is read on bg-destructive/20 too, where 44% was 4.44:1.
  destructiveEmphasis: { h: 2, s: 62, l: 40 },
  success: { h: 135, s: 41, l: 30 },
  successForeground: WHITE,
  warning: { h: 39, s: 100, l: 27 },
  warningForeground: WHITE,

  border: { h: 80, s: 3, l: 83 },
  input: WHITE,
  ring: GLACIER_DEEP,
  controlBorder: controlBorderFor(PURPLE, Object.values(lightSurfaces)),
};
