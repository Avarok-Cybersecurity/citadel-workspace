/**
 * A derived look as CSS custom properties. Pure: strings out, no DOM.
 *
 * Every name starts `--m-`, so none can collide with a palette token, and `MATERIAL_VAR_NAMES` is
 * the complete list, which is what lets apply-material.ts take a look off again without residue.
 * styles/material.css only ever reads these; it holds no numbers of its own.
 */
import type { HslColor, ThemeMode } from '../theme-types';
import { toCssValue } from '../hsl';
import type { DerivedLook, MaterialTokens } from './derive-material';
import { BACKDROP_GUARD, wrapHue } from './rgb';
import { SECOND_HUE, SECOND_SHEEN_SHARE, SHEEN, SHIPPED_RADII, type GroundField, type GroundTone, type StrengthSpec, type WashField } from './strength-spec';
import type { BackdropGuard } from '@/lib/theme/material/rgb';

const FLAT: string = 'linear-gradient(transparent, transparent)';
const LATTICE_PX: number = 48;
const TOP_LIGHT_PX: number = 140;

const SHADOWS: Readonly<Record<ThemeMode, Readonly<Record<'chrome' | 'float' | 'sheet' | 'scrim', string>>>> = {
  dark: {
    chrome: '0 10px 30px -14px hsl(240 40% 2% / .7)',
    float: '0 2px 6px hsl(240 40% 2% / .3), 0 22px 56px -14px hsl(240 40% 2% / .75)',
    sheet: '0 10px 30px -16px hsl(240 40% 2% / .7)',
    scrim: '240 30% 4% / .55',
  },
  light: {
    chrome: '0 8px 24px -14px hsl(240 30% 30% / .25)',
    float: '0 2px 6px hsl(240 30% 20% / .08), 0 20px 48px -14px hsl(240 30% 20% / .28)',
    sheet: '0 8px 24px -16px hsl(240 30% 30% / .22)',
    scrim: '240 20% 20% / .28',
  },
};

const EDGES: Readonly<Record<ThemeMode, Readonly<Record<'edge' | 'edgeLight' | 'edgeFloat' | 'edgeLightFloat' | 'sheetEdge', string>>>> = {
  dark: { edge: '0 0% 100% / .09', edgeLight: '0 0% 100% / .10', edgeFloat: '0 0% 100% / .16', edgeLightFloat: '0 0% 100% / .30', sheetEdge: '0 0% 100% / .07' },
  light: { edge: '240 30% 20% / .10', edgeLight: '0 0% 100% / .85', edgeFloat: '240 30% 20% / .12', edgeLightFloat: '0 0% 100% / .95', sheetEdge: '240 30% 20% / .08' },
};

const num = (n: number): string => String(Math.round(n * 1000) / 1000);
const tone = (hue: number, s: number, l: number, alpha: number): string => `hsl(${Math.round(wrapHue(hue))} ${s}% ${l}% / ${num(alpha)})`;

function latticeCss(grid: GroundTone): string[] {
  const line: string = tone(grid.h, grid.s, grid.l, grid.alpha);
  return ['', '90deg, '].map((dir: string): string => `linear-gradient(${dir}${line} 1px, transparent 1px) 0 0 / ${LATTICE_PX}px ${LATTICE_PX}px`);
}

export function groundCss(hue: number, spec: StrengthSpec): string {
  const lattice: string[] = spec.lattice === null ? [] : latticeCss(spec.lattice);
  const fields: string[] = spec.fields.map((f: GroundField): string => `radial-gradient(${f.shape}, ${tone(hue + f.hue, f.s, f.l, f.alpha)}, transparent ${spec.fade}%)`);
  const topLight: string[] = spec.topLight > 0 ? [`linear-gradient(hsl(0 0% 100% / ${num(spec.topLight)}), transparent ${TOP_LIGHT_PX}px)`] : [];
  return [...lattice, ...fields, ...topLight, `hsl(${Math.round(wrapHue(hue + spec.base.hue))} ${spec.base.s}% ${spec.base.l}%)`].join(', ');
}

/** The colour the browser's own chrome should take: the ground under the top bar, as one opaque colour. */
export function groundBase(hue: number, spec: StrengthSpec): HslColor {
  return { h: Math.round(wrapHue(hue + spec.base.hue)), s: spec.base.s, l: spec.base.l };
}

function glassVars(t: MaterialTokens, spec: StrengthSpec): Record<string, string> {
  const guard: BackdropGuard = BACKDROP_GUARD[t.mode];
  const sheen: { top: number; s: number; l: number; alpha: number; } = SHEEN[t.mode];
  const guardCss: string = `contrast(${guard.contrast}) brightness(${guard.brightness})`;
  const wash: string = spec.wash
    .map((w: WashField): string => `radial-gradient(${w.shape}, ${tone(t.hue + w.hue, w.s, w.l, w.alpha * t.opacities.wash)}, transparent 60%)`)
    .join(', ');
  return {
    '--m-bf': `blur(${spec.blurPx}px) saturate(${spec.saturate})`,
    '--m-bf-guarded': `blur(${spec.floatBlurPx}px) saturate(${spec.saturate}) ${guardCss}`,
    '--m-bf-float': `blur(${spec.floatBlurPx}px) saturate(${num(spec.floatSaturate)}) ${guardCss}`,
    '--m-r-panel': `${spec.radii.panel}px`,
    '--m-r-float': `${spec.radii.float}px`,
    '--m-r-dialog': `${spec.radii.dialog}px`,
    '--m-grain-img': `var(--m-tile-${spec.tile})`,
    '--m-grain-img-float': `var(--m-tile-${spec.floatTile})`,
    '--m-ground': groundCss(t.hue, spec),
    '--m-sheen-top': num(sheen.top * t.opacities.sheen),
    '--m-sheen-a': tone(t.hue, sheen.s, sheen.l, sheen.alpha * t.opacities.sheen),
    '--m-sheen-b': tone(t.hue + SECOND_HUE, sheen.s, sheen.l, sheen.alpha * t.opacities.sheen * SECOND_SHEEN_SHARE),
    '--m-sheet-wash': t.opacities.wash > 0 ? wash : FLAT,
    '--m-edge': EDGES[t.mode].edge,
    '--m-edge-light': EDGES[t.mode].edgeLight,
    '--m-edge-float': EDGES[t.mode].edgeFloat,
    '--m-edge-light-float': EDGES[t.mode].edgeLightFloat,
    '--m-sheet-edge': EDGES[t.mode].sheetEdge,
  };
}

const SOLID_VARS: Readonly<Record<string, string>> = {
  '--m-bf': 'none', '--m-bf-guarded': 'none', '--m-bf-float': 'none',
  '--m-r-panel': `${SHIPPED_RADII.panel}px`, '--m-r-float': `${SHIPPED_RADII.float}px`, '--m-r-dialog': `${SHIPPED_RADII.dialog}px`,
  '--m-grain-img': 'none', '--m-grain-img-float': 'none',
  '--m-ground': 'hsl(var(--input))',
  '--m-sheen-top': '0', '--m-sheen-a': 'transparent', '--m-sheen-b': 'transparent', '--m-sheet-wash': FLAT,
  '--m-edge': 'var(--border)', '--m-edge-float': 'var(--border)', '--m-sheet-edge': 'var(--border)',
};

export function materialCssVars(look: DerivedLook): Record<string, string> {
  const t: MaterialTokens | null = look.tokens;
  if (t === null) return {};
  const shadows: Readonly<Record<"chrome" | "float" | "sheet" | "scrim", string>> = SHADOWS[t.mode];
  const solidLight: string = t.mode === 'dark' ? '0 0% 100% / .05' : '0 0% 100% / .8';
  return {
    '--m-a-chrome': num(t.opacities.chrome),
    '--m-a-over': num(t.opacities.over),
    '--m-a-float': num(t.opacities.float),
    '--m-sel-a': num(t.opacities.selected),
    '--m-tint-chrome': toCssValue(t.tints.chrome),
    '--m-tint-over': toCssValue(t.tints.over),
    '--m-tint-float': toCssValue(t.tints.float),
    '--m-shadow-chrome': shadows.chrome,
    '--m-shadow-float': shadows.float,
    '--m-shadow-sheet': shadows.sheet,
    '--m-scrim': shadows.scrim,
    ...(t.spec === null ? { ...SOLID_VARS, '--m-edge-light': solidLight, '--m-edge-light-float': solidLight } : glassVars(t, t.spec)),
  };
}

/** Every name a look can write, so a look can be removed completely. */
export const MATERIAL_VAR_NAMES: readonly string[] = [
  '--m-a-chrome', '--m-a-over', '--m-a-float', '--m-sel-a', '--m-tint-chrome', '--m-tint-over', '--m-tint-float',
  '--m-shadow-chrome', '--m-shadow-float', '--m-shadow-sheet', '--m-scrim',
  '--m-bf', '--m-bf-guarded', '--m-bf-float', '--m-r-panel', '--m-r-float', '--m-r-dialog', '--m-grain-img', '--m-grain-img-float', '--m-ground',
  '--m-sheen-top', '--m-sheen-a', '--m-sheen-b', '--m-sheet-wash',
  '--m-edge', '--m-edge-light', '--m-edge-float', '--m-edge-light-float', '--m-sheet-edge',
];
