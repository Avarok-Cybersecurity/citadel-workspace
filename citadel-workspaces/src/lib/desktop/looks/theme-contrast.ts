/**
 * Whether a look's text stays readable for any workspace colour. A look's colours are the
 * workspace's; its numbers decide how much of the brand colour is in a bar or the ground and how
 * much of a window is see-through. This works out each surface text stands on, the way the
 * look's own stylesheet mixes it, for every preset workspace theme in light and in dark, and
 * names any that falls under 4.5:1. One rule for a built-in look and a theme package. Pure.
 *
 * Each surface below is written beside the rule it mirrors; a stylesheet that changes how it
 * mixes changes it here too (every-look-fills-the-whole-description.test.ts holds the three to
 * the parts, this holds them to the contrast).
 */
import { PRESET_THEMES } from '@/lib/theme/presets';
import type { ThemePalette, WorkspaceTheme } from '@/lib/theme/theme-types';
import { contrast, mix, over, rgbOf, type Rgb } from './colour-mix';
import type { LookId, LookTokens } from './look-spec';

export const MIN_TEXT_CONTRAST: number = 4.5;
export type ColourMode = 'light' | 'dark';
export interface WorkspaceColour { readonly name: string; readonly mode: ColourMode; readonly palette: ThemePalette }
export const WORKSPACE_COLOURS: readonly WorkspaceColour[] = PRESET_THEMES.flatMap((theme: WorkspaceTheme): WorkspaceColour[] => [
  { name: theme.name, mode: 'light', palette: theme.light },
  { name: theme.name, mode: 'dark', palette: theme.dark },
]);

/** What a window's edge needs against whatever is behind it (WCAG 1.4.11). */
export const MIN_EDGE_CONTRAST: number = 3;
interface Pair { readonly what: string; readonly ink: Rgb; readonly on: Rgb; readonly min?: number }
type Surfaces = (tokens: LookTokens, palette: ThemePalette) => Pair[];

const SURFACES: { readonly [K in LookId]: Surfaces } = {
  // classic.css: --desk-hue under a title (the gradient darkens only below it); an icon's name on its plate over the ground's glow.
  classic: (t: LookTokens, p: ThemePalette): Pair[] => {
    const hue: Rgb = mix(rgbOf(p.primary), t.tint, rgbOf(p.surface));
    const ground: Rgb = mix(hue, t.ground, rgbOf(p.background));
    return [
      { what: 'a title bar', ink: rgbOf(p.primaryForeground), on: hue },
      { what: 'an icon’s name on the ground', ink: rgbOf(p.foreground), on: over(rgbOf(p.background), 0.85, over(rgbOf(p.primaryAccent), 0.3, ground)) },
    ];
  },
  // ledge.css: --l-surface2 under a title; the label's plate over the deepest band.
  ledge: (t: LookTokens, p: ThemePalette): Pair[] => {
    const band: Rgb = mix(rgbOf(p.primary), t.ground, rgbOf(p.background));
    return [
      { what: 'a title bar', ink: rgbOf(p.foreground), on: mix(rgbOf(p.primary), t.tint, rgbOf(p.surface)) },
      { what: 'an icon’s name on the ground', ink: rgbOf(p.foreground), on: over(rgbOf(p.card), 0.82, mix(rgbOf(p.primary), 10, band)) },
    ];
  },
  // altitude.css: the root's ground, twice as tinted at its foot; a window is the card, see-through over it and
  // over nothing else, since the bar and the dock stand outside the windows' stage.
  altitude: (t: LookTokens, p: ThemePalette): Pair[] => {
    const foot: Rgb = mix(rgbOf(p.primary), Math.min(100, t.ground * 2), rgbOf(p.background));
    // --a-rim: what tells a window from the ground and from the window under it, without a shadow or a colour.
    const rim: Rgb = mix(rgbOf(p.foreground), 35, rgbOf(p.controlBorder));
    return [
      { what: 'a window’s edge against the ground', ink: rim, on: foot, min: MIN_EDGE_CONTRAST },
      { what: 'a window’s edge against another window', ink: rim, on: rgbOf(p.card), min: MIN_EDGE_CONTRAST },
      { what: 'a title bar', ink: rgbOf(p.foreground), on: over(rgbOf(p.card), t.glass / 100, foot) },
      { what: 'a name on the ground', ink: rgbOf(p.foreground), on: foot },
    ];
  },
};

/** ground.css: an icon's name stands on a solid plate, as what is behind it may be a person's own picture; and on the brand colour while it is chosen. */
const name = (p: ThemePalette): Pair => ({ what: 'an icon’s name', ink: rgbOf(p.foreground), on: rgbOf(p.card) });
const chosenName = (p: ThemePalette): Pair => ({ what: 'a chosen icon’s name', ink: rgbOf(p.primaryForeground), on: rgbOf(p.primary) });

interface Measured { readonly what: string; readonly ratio: number; readonly min: number; readonly colour: WorkspaceColour }
function measured(base: LookId, tokens: LookTokens): Measured[] {
  return WORKSPACE_COLOURS.flatMap((colour: WorkspaceColour): Measured[] =>
    [...SURFACES[base](tokens, colour.palette), name(colour.palette), chosenName(colour.palette)].map((pair: Pair): Measured => ({ what: pair.what, ratio: contrast(pair.ink, pair.on), min: pair.min ?? MIN_TEXT_CONTRAST, colour })));
}

/** The lowest contrast any text of this look reaches, over every workspace colour. */
export function lowestContrast(base: LookId, tokens: LookTokens): number {
  return Math.min(...measured(base, tokens).filter((m: Measured): boolean => m.min === MIN_TEXT_CONTRAST).map((m: Measured): number => m.ratio));
}

/** The lowest contrast a window's edge reaches against what is behind it; Infinity for a look that tells windows apart another way. */
export function lowestEdgeContrast(base: LookId, tokens: LookTokens): number {
  return Math.min(...measured(base, tokens).filter((m: Measured): boolean => m.min === MIN_EDGE_CONTRAST).map((m: Measured): number => m.ratio));
}

/** Each kind of text that falls under 4.5:1, once, at its worst; empty when none does. */
export function contrastFaults(base: LookId, tokens: LookTokens): string[] {
  const worst: Map<string, Measured> = new Map<string, Measured>();
  for (const m of measured(base, tokens)) {
    const seen: Measured | undefined = worst.get(m.what);
    if (m.ratio < m.min && (seen === undefined || m.ratio < seen.ratio)) worst.set(m.what, m);
  }
  return [...worst.values()].map((m: Measured): string => `${m.what} would be ${m.ratio.toFixed(2)}:1 in ${m.colour.name} (${m.colour.mode}), under ${m.min}:1`);
}
