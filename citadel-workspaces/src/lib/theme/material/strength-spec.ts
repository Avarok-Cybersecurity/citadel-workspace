/**
 * What each glass strength asks for, before any palette is consulted. These are requests: the
 * opacities are raised per palette until every text pair clears AA (derive-material.ts), so a
 * palette that cannot carry a strength gets a more opaque version of it rather than a failing one.
 */
import type { ThemeMode } from '../theme-types';
import type { GlassStrength } from './material-types';
import { CELESTIAL_SPEC } from './celestial-strength';

/** One radial field of the ground: hue offset from the palette's primary hue, S, L, alpha, shape. */
export interface GroundField {
  hue: number;
  s: number;
  l: number;
  alpha: number;
  shape: string;
}

export type GrainTile = 'soft' | 'fine' | 'strong' | 'frost' | 'frost-strong';

export interface StrengthSpec {
  /** Requested opacity of the top bar and sidebar, the header and dock, and floating layers. */
  chrome: number;
  over: number;
  float: number;
  blurPx: number;
  saturate: number;
  /** Which texture tile the chrome and the floating layers carry (styles/material.css holds the tiles). */
  tile: GrainTile;
  floatTile: GrainTile;
  /** The ground's flat colour under the fields: hue offset, S, L. */
  base: { hue: number; s: number; l: number };
  fields: readonly GroundField[];
  /** How much of the sheen a floating layer carries. */
  sheen: number;
  /**
   * Whether floating layers must clear AA even if the browser paints no backdrop filter at all, so with
   * the guard counted for nothing. True for Mist: it is the default, what everyone sees unless they
   * choose otherwise, and must not rest on one browser feature being painted. Frost and Prism are
   * asked for, and are as see-through as the guard allows.
   */
  floatsWithoutGuard: boolean;
  /** Blur and saturation of floating layers (menus, dialogs, toasts), before the backdrop guard. */
  floatBlurPx: number;
  floatSaturate: number;
  /** Where each ground field has faded out, as a percentage of its shape. */
  fade: number;
  /** A faint square lattice drawn over the ground, absolute colour; null for none. */
  lattice: GroundTone | null;
  /** White laid along the top of the ground, as an alpha; 0 for none. */
  topLight: number;
  /**
   * Whether surfaces with little colour of their own are pulled toward the primary hue
   * (glass-palette.ts). False keeps a neutral palette neutral.
   */
  tintsSurfaces: boolean;
  /** Which palette token the top bar and sidebar are tinted with first. */
  chromeTint: 'input' | 'card';
  /** Corner radii in px: the sidebar and sheet, menus and other floating layers, and dialogs. */
  radii: { panel: number; float: number; dialog: number };
  /** The radial washes on the sheet that tie it to the ground, at their strongest point. */
  wash: readonly WashField[];
}

/** An absolute colour with an alpha: not measured from the palette's hue. */
export interface GroundTone {
  h: number;
  s: number;
  l: number;
  alpha: number;
}

/** One radial wash on the sheet: hue offset from the primary, S, L, alpha, and where it sits. */
export interface WashField {
  hue: number;
  s: number;
  l: number;
  alpha: number;
  shape: string;
}

const TL: string = '120% 90% at 0% 0%';
const TR: string = '90% 80% at 100% 0%';
const BOTTOM: string = '80% 70% at 70% 110%';

const WASH_TL: string = '90% 60% at 0% 0%';
const WASH_TR: string = '80% 60% at 100% 0%';
/** The corners the refined layout shipped with: Mist, Frost, Prism and solid. */
export const SHIPPED_RADII: Readonly<{ panel: number; float: number; dialog: number }> = { panel: 16, float: 14, dialog: 14 };
type Shipped = Pick<StrengthSpec, 'fade' | 'lattice' | 'topLight' | 'tintsSurfaces' | 'chromeTint' | 'radii' | 'wash'>;
/** What Mist, Frost and Prism share beyond their own numbers: the look the glass shipped with. */
const SHIPPED: Readonly<Record<ThemeMode, Shipped>> = {
  dark: { fade: 62, lattice: null, topLight: 0, tintsSurfaces: true, chromeTint: 'input', radii: SHIPPED_RADII,
    wash: [{ hue: 0, s: 60, l: 40, alpha: 0.1, shape: WASH_TL }, { hue: -59, s: 60, l: 34, alpha: 0.08, shape: WASH_TR }] },
  light: { fade: 62, lattice: null, topLight: 0, tintsSurfaces: true, chromeTint: 'input', radii: SHIPPED_RADII,
    wash: [{ hue: 0, s: 85, l: 88, alpha: 0.28, shape: WASH_TL }, { hue: -61, s: 85, l: 86, alpha: 0.22, shape: WASH_TR }] },
};

export const STRENGTH_SPECS: Readonly<Record<GlassStrength, Readonly<Record<ThemeMode, StrengthSpec>>>> = {
  celestial: CELESTIAL_SPEC,
  mist: {
    dark: { ...SHIPPED.dark, floatBlurPx: 19, floatSaturate: 1.8, chrome: 0.82, over: 0.86, float: 0.84, blurPx: 16, saturate: 1.2, tile: 'soft', floatTile: 'fine', sheen: 0.3, floatsWithoutGuard: true, base: { hue: 0, s: 18, l: 9 },
      fields: [{ hue: -6, s: 26, l: 22, alpha: 0.7, shape: TL }, { hue: -45, s: 26, l: 20, alpha: 0.6, shape: TR }, { hue: 40, s: 18, l: 18, alpha: 0.5, shape: BOTTOM }] },
    light: { ...SHIPPED.light, floatBlurPx: 19, floatSaturate: 1.8, chrome: 0.82, over: 0.86, float: 0.86, blurPx: 16, saturate: 1.2, tile: 'soft', floatTile: 'fine', sheen: 0.3, floatsWithoutGuard: true, base: { hue: -17, s: 22, l: 96 },
      fields: [{ hue: -6, s: 40, l: 92, alpha: 0.9, shape: TL }, { hue: -45, s: 40, l: 92, alpha: 0.85, shape: TR }, { hue: 40, s: 30, l: 94, alpha: 0.8, shape: BOTTOM }] },
  },
  frost: {
    dark: { ...SHIPPED.dark, floatBlurPx: 34, floatSaturate: 2.4, chrome: 0.6, over: 0.74, float: 0.74, blurPx: 28, saturate: 1.6, tile: 'fine', floatTile: 'strong', sheen: 0.55, floatsWithoutGuard: false, base: { hue: -21, s: 32, l: 8 },
      fields: [{ hue: 0, s: 55, l: 34, alpha: 0.75, shape: TL }, { hue: -59, s: 60, l: 28, alpha: 0.65, shape: TR }, { hue: 73, s: 40, l: 26, alpha: 0.55, shape: BOTTOM }] },
    light: { ...SHIPPED.light, floatBlurPx: 34, floatSaturate: 2.4, chrome: 0.6, over: 0.78, float: 0.8, blurPx: 28, saturate: 1.6, tile: 'fine', floatTile: 'strong', sheen: 0.55, floatsWithoutGuard: false, base: { hue: -17, s: 33, l: 96 },
      fields: [{ hue: 0, s: 85, l: 88, alpha: 0.95, shape: TL }, { hue: -61, s: 85, l: 86, alpha: 0.9, shape: TR }, { hue: 127, s: 95, l: 90, alpha: 0.85, shape: BOTTOM }] },
  },
  prism: {
    dark: { ...SHIPPED.dark, floatBlurPx: 48, floatSaturate: 2.85, chrome: 0.58, over: 0.74, float: 0.78, blurPx: 40, saturate: 1.9, tile: 'frost', floatTile: 'frost-strong', sheen: 0.75, floatsWithoutGuard: false, base: { hue: -17, s: 40, l: 7 },
      fields: [{ hue: 5, s: 72, l: 40, alpha: 0.85, shape: '110% 85% at 0% 0%' }, { hue: -67, s: 85, l: 30, alpha: 0.75, shape: '85% 80% at 100% 0%' },
        { hue: 81, s: 65, l: 34, alpha: 0.6, shape: '75% 70% at 72% 112%' }, { hue: 143, s: 80, l: 40, alpha: 0.22, shape: '40% 40% at 28% 100%' }] },
    light: { ...SHIPPED.light, floatBlurPx: 48, floatSaturate: 2.85, chrome: 0.46, over: 0.78, float: 0.8, blurPx: 40, saturate: 1.9, tile: 'frost', floatTile: 'frost-strong', sheen: 0.75, floatsWithoutGuard: false, base: { hue: -17, s: 40, l: 97 },
      fields: [{ hue: 5, s: 95, l: 82, alpha: 0.95, shape: '110% 85% at 0% 0%' }, { hue: -69, s: 90, l: 78, alpha: 0.9, shape: '85% 80% at 100% 0%' },
        { hue: 83, s: 95, l: 86, alpha: 0.85, shape: '75% 70% at 72% 112%' }, { hue: 143, s: 95, l: 84, alpha: 0.5, shape: '40% 40% at 28% 100%' }] },
  },
};

/** The sheen on floating glass at full strength: white along the top edge, and the theme's hue in two corners. */
export const SHEEN: Readonly<Record<ThemeMode, { top: number; s: number; l: number; alpha: number }>> = {
  dark: { top: 0.04, s: 80, l: 40, alpha: 0.14 },
  light: { top: 0.55, s: 85, l: 80, alpha: 0.14 },
};
/** The second sheen corner, and the second ground field, sit this far round the wheel from the first. */
export const SECOND_HUE: number = -59;
export const SECOND_SHEEN_SHARE: number = 0.7;
