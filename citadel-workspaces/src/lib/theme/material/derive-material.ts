/**
 * The one place a look is decided: palette + mode + material + strength in, every token out.
 *
 * A strength is a request (strength-spec.ts). Here it meets the palette: the opacities are raised,
 * and failing that the sheen and the sheet's wash are withdrawn, until every text pair on a
 * translucent surface clears AA against its worst backdrop. So "Prism on Solarized" is whatever
 * Prism can be on Solarized, never a combination that fails.
 */
import type { HslColor, ThemeMode, ThemePalette } from '../theme-types';
import { glassPalette } from './glass-palette';
import { AA_TEXT, lowestIn, paletteTints, worstCase, type Opacities, type PairGroup, type PairResult, type Tints } from './material-contrast';
import type { AppearanceChoice, GlassStrength } from './material-types';
import { STRENGTH_SPECS, type StrengthSpec } from './strength-spec';

export const OPACITY_STEP: number = 0.02;
const WITHDRAW_STEP: number = 0.25;
/** The selected row's tint of the primary colour. */
export const SELECTED_ALPHA: Readonly<Record<'solid' | 'glass', Readonly<Record<ThemeMode, number>>>> = {
  solid: { dark: 0.24, light: 0.13 },
  glass: { dark: 0.26, light: 0.14 },
};

export interface MaterialTokens {
  material: 'solid' | 'glass';
  strength: GlassStrength;
  mode: ThemeMode;
  /** The palette's primary hue, which the ground, sheen and wash are measured from. */
  hue: number;
  opacities: Opacities;
  /** Null for solid: nothing is see-through, so there is no ground, blur or grain to describe. */
  spec: StrengthSpec | null;
  /** What the top bar and sidebar, the header and dock, and floating layers are tinted with. */
  tints: Tints;
}

export interface DerivedLook {
  choice: AppearanceChoice;
  mode: ThemeMode;
  /** The palette as painted: the glass look tints its surfaces, the others leave it alone. */
  palette: ThemePalette;
  /** Null for classic, which writes nothing. */
  tokens: MaterialTokens | null;
  /** The worst-case pairs for glass; empty where nothing is translucent. */
  pairs: PairResult[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
/** Past this a layer no longer reads as glass, so the sheen goes before the opacity does. */
const GLASS_CEILING: number = 0.92;

interface Level {
  group: PairGroup;
  field: 'chrome' | 'over' | 'float';
  /** Tints to try, the palette's own token first. A later one is used only where the first cannot pass even opaque. */
  candidates: readonly HslColor[];
}

/**
 * The lowest opacity from `from` upward at which `group` passes, or null if it never does below `ceiling`.
 */
function lowestPassing(measure: (alpha: number) => number, from: number, ceiling: number): number | null {
  for (let alpha: number = from; alpha <= ceiling + 1e-9; alpha = round2(alpha + OPACITY_STEP)) {
    if (measure(Math.min(1, alpha)) >= AA_TEXT) return Math.min(1, alpha);
  }
  return null;
}

function settle(palette: ThemePalette, mode: ThemeMode, spec: StrengthSpec, requested: Opacities): { opacities: Opacities; tints: Tints } {
  const a: Opacities = { ...requested };
  const tints: Tints = paletteTints(palette);
  const lowest = (group: PairGroup): number => {
    const painted: number = lowestIn(worstCase(palette, mode, spec, a, tints), group);
    // The default strength's floating layers must also pass with the guard not painted (strength-spec.ts).
    if (group !== 'float' || !spec.floatsWithoutGuard) return painted;
    return Math.min(painted, lowestIn(worstCase(palette, mode, spec, a, tints, false), group));
  };
  const levels: readonly Level[] = [
    { group: 'chrome', field: 'chrome', candidates: spec.chromeTint === 'card' ? [palette.card, palette.input, palette.background] : [palette.input, palette.card, palette.background] },
    { group: 'over', field: 'over', candidates: [palette.card, palette.background] },
    { group: 'float', field: 'float', candidates: [palette.popover, palette.background] },
  ];
  for (const level of levels) {
    const sheens: readonly number[] = level.field === 'float' ? [1, 0.75, 0.5, 0.25, 0].map((k: number): number => round2(requested.sheen * k)) : [a.sheen];
    const attempt = (ceiling: number): boolean => {
      for (const candidate of level.candidates) for (const sheen of sheens) {
        tints[level.field] = candidate;
        if (level.field === 'float') a.sheen = sheen;
        const found: number | null = lowestPassing((alpha: number): number => { a[level.field] = alpha; return lowest(level.group); }, requested[level.field], ceiling);
        if (found !== null) { a[level.field] = found; return true; }
      }
      return false;
    };
    if (!attempt(GLASS_CEILING) && !attempt(1)) {
      tints[level.field] = level.candidates[0];
      a[level.field] = 1;
      if (level.field === 'float') a.sheen = 0;
    }
  }
  while (lowest('sheet') < AA_TEXT && a.wash > 0) a.wash = Math.max(0, round2(a.wash - WITHDRAW_STEP));
  return { opacities: a, tints };
}

export function deriveLook(palette: ThemePalette, mode: ThemeMode, choice: AppearanceChoice): DerivedLook {
  if (choice.material === 'classic') return { choice, mode, palette, tokens: null, pairs: [] };
  const hue: number = palette.primary.h;
  if (choice.material === 'solid') {
    const opacities: Opacities = { chrome: 1, over: 1, float: 1, sheen: 0, wash: 0, selected: SELECTED_ALPHA.solid[mode] };
    return { choice, mode, palette, tokens: { material: 'solid', strength: choice.strength, mode, hue, opacities, spec: null, tints: { chrome: palette.card, over: palette.card, float: palette.popover } }, pairs: [] };
  }
  const spec: StrengthSpec = STRENGTH_SPECS[choice.strength][mode];
  const tinted: ThemePalette = spec.tintsSurfaces ? glassPalette(palette, mode) : palette;
  const requested: Opacities = { chrome: spec.chrome, over: spec.over, float: spec.float, sheen: spec.sheen, wash: 1, selected: SELECTED_ALPHA.glass[mode] };
  const { opacities, tints } = settle(tinted, mode, spec, requested);
  return {
    choice, mode, palette: tinted,
    tokens: { material: 'glass', strength: choice.strength, mode, hue, opacities, spec, tints },
    pairs: worstCase(tinted, mode, spec, opacities, tints),
  };
}
