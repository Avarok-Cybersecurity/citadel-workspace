/**
 * Celestial glass, the default strength since 2026-12-11. From the approved design's glass rules:
 *
 * - near-black (#050506) or celestial (#EAEBE9) grounds, lit purple from the upper left and glacier
 *   blue from the lower right, under a faint 48px lattice;
 * - three depths: bars and sidebar blur 16px, floating layers 28px, inputs solid; saturate 1.7;
 * - surfaces stay neutral rather than being pulled toward the purple;
 * - panels and dialogs round at 22px, menus at 14px.
 *
 * Like every strength these are requests: derive-material.ts raises the opacities per palette
 * until every text pair clears AA, so Celestial on another palette is as see-through as it can be.
 *
 * Floating layers ask for 0.92 (dark) and 0.88 (light) where the design draws 0.82 and 0.84: as
 * the default, Celestial's menus must clear AA even in a browser that paints no backdrop blur
 * (floatsWithoutGuard), and those are the lowest opacities that do on its own palette.
 *
 * The design draws the sheet itself as glass over the ground. Here the sheet stays opaque (where
 * things are read and written, styles/material.css) and the wash paints what the ground's glow
 * would show through it: the glow's alpha times the share of the ground the design's sheet lets
 * through (0.38 dark, 0.34 light).
 */
import type { ThemeMode } from '../theme-types';
import type { StrengthSpec } from './strength-spec';

const GLOW_TL: string = '70% 60% at 0% 0%';
const GLOW_BR: string = '60% 55% at 100% 100%';
/** Glacier (#7DD3FC, hue 199) and its deep daytime form (#0B6FA8, hue 202), from the purple's 256. */
const GLACIER_HUE: number = -57;
const GLACIER_DEEP_HUE: number = -54;
const SHARED = { blurPx: 16, saturate: 1.7, floatBlurPx: 28, floatSaturate: 1.7, fade: 70, tile: 'soft', floatTile: 'fine',
  floatsWithoutGuard: true, tintsSurfaces: false, chromeTint: 'card', radii: { panel: 22, float: 14, dialog: 22 } } as const satisfies Partial<StrengthSpec>;

export const CELESTIAL_SPEC: Readonly<Record<ThemeMode, StrengthSpec>> = {
  dark: {
    ...SHARED, chrome: 0.66, over: 0.74, float: 0.92, sheen: 0.08,
    base: { hue: -16, s: 9, l: 2 },
    fields: [{ hue: 0, s: 45, l: 45, alpha: 0.42, shape: GLOW_TL }, { hue: GLACIER_HUE, s: 95, l: 74, alpha: 0.16, shape: GLOW_BR }],
    lattice: { h: 0, s: 0, l: 100, alpha: 0.022 },
    topLight: 0.05,
    wash: [{ hue: 0, s: 45, l: 45, alpha: 0.16, shape: GLOW_TL }, { hue: GLACIER_HUE, s: 95, l: 74, alpha: 0.06, shape: GLOW_BR }],
  },
  light: {
    ...SHARED, chrome: 0.7, over: 0.78, float: 0.88, sheen: 0.3,
    base: { hue: -166, s: 5, l: 92 },
    fields: [{ hue: 0, s: 45, l: 45, alpha: 0.2, shape: GLOW_TL }, { hue: GLACIER_DEEP_HUE, s: 88, l: 35, alpha: 0.14, shape: GLOW_BR }],
    lattice: { h: 240, s: 9, l: 2, alpha: 0.03 },
    topLight: 0,
    wash: [{ hue: 0, s: 45, l: 45, alpha: 0.07, shape: GLOW_TL }, { hue: GLACIER_DEEP_HUE, s: 88, l: 35, alpha: 0.05, shape: GLOW_BR }],
  },
};
