/**
 * The worst case for every text pair a material puts on a translucent surface. Pure.
 *
 * "Worst" is the backdrop that hurts most, not the likely one: for chrome, every point the ground
 * can reach including all its fields stacked; for glass over content and floating glass, pure
 * white, pure black, the palette's own filled bubble and the sheet, after the backdrop guard; and
 * for floating glass and the sheet, with their sheen and wash at their strongest point too.
 */
import type { HslColor, ThemeMode, ThemePalette } from '../theme-types';
import { BACKDROP_GUARD, BLACK, WHITE, contrast, guarded, hslToRgb, over, type Rgb } from './rgb';
import { SECOND_HUE, SECOND_SHEEN_SHARE, SHEEN, type GroundTone, type StrengthSpec } from './strength-spec';
import type { BackdropGuard } from '@/lib/theme/material/rgb';

export const AA_TEXT: number = 4.5;

export interface Opacities {
  chrome: number;
  over: number;
  float: number;
  /** 0..1 share of the strength's sheen and of the sheet wash that is drawn. */
  sheen: number;
  wash: number;
  /** Opacity of the selected row's tint of the primary colour. */
  selected: number;
}

/** What each translucent level is tinted with. Normally the palette's own token; see derive-material.ts. */
export interface Tints {
  chrome: HslColor;
  over: HslColor;
  float: HslColor;
}

export function paletteTints(palette: ThemePalette): Tints {
  return { chrome: palette.input, over: palette.card, float: palette.popover };
}

export type PairGroup = 'chrome' | 'over' | 'float' | 'sheet';
export interface PairResult {
  group: PairGroup;
  pair: string;
  ratio: number;
}

const tone = (hue: number, s: number, l: number): Rgb => hslToRgb({ h: hue, s, l });

export function groundExtremes(palette: ThemePalette, spec: StrengthSpec): Rgb[] {
  const hue: number = palette.primary.h;
  const base: Rgb = tone(hue + spec.base.hue, spec.base.s, spec.base.l);
  const each: Rgb[] = spec.fields.map((f): Rgb => over(tone(hue + f.hue, f.s, f.l), f.alpha, base));
  const stacked: Rgb = spec.fields.reduce((acc: Rgb, f): Rgb => over(tone(hue + f.hue, f.s, f.l), f.alpha, acc), base);
  const lit: Rgb = over(WHITE, spec.topLight, stacked);
  const grid: GroundTone | null = spec.lattice;
  const latticed: Rgb[] = grid === null ? [] : [base, lit].map((g: Rgb): Rgb => over(tone(grid.h, grid.s, grid.l), grid.alpha, g));
  return [base, ...each, stacked, lit, ...latticed];
}

function lowest(texts: readonly HslColor[], surfaces: readonly Rgb[]): number {
  let min: number = Infinity;
  for (const text of texts) for (const surface of surfaces) min = Math.min(min, contrast(hslToRgb(text), surface));
  return min;
}

/**
 * `guardPainted: false` measures floating and over-content glass as a browser that reports
 * backdrop-filter and paints none of it would draw them: the tint over the raw backdrop.
 */
export function worstCase(palette: ThemePalette, mode: ThemeMode, spec: StrengthSpec, a: Opacities, tints: Tints = paletteTints(palette), guardPainted: boolean = true): PairResult[] {
  const hue: number = palette.primary.h;
  const rgb = (key: keyof ThemePalette): Rgb => hslToRgb(palette[key]);
  const guard: BackdropGuard = BACKDROP_GUARD[mode];

  const chrome: Rgb[] = groundExtremes(palette, spec).map((g: Rgb): Rgb => over(hslToRgb(tints.chrome), a.chrome, g));
  const selected: Rgb[] = chrome.map((c: Rgb): Rgb => over(rgb('primary'), a.selected, c));

  const behind: Rgb[] = [WHITE, BLACK, rgb('primary'), rgb('background')].map((c: Rgb): Rgb => (guardPainted ? guarded(c, guard) : c));
  const overContent: Rgb[] = behind.map((b: Rgb): Rgb => over(hslToRgb(tints.over), a.over, b));

  const sheen: { top: number; s: number; l: number; alpha: number; } = SHEEN[mode];
  const first: Rgb = tone(hue, sheen.s, sheen.l);
  const second: Rgb = tone(hue + SECOND_HUE, sheen.s, sheen.l);
  const floating: Rgb[] = behind
    .map((b: Rgb): Rgb => over(hslToRgb(tints.float), a.float, b))
    .flatMap((c: Rgb): Rgb[] => [c, over(first, sheen.alpha * a.sheen, c), over(second, sheen.alpha * a.sheen * SECOND_SHEEN_SHARE, c)])
    .flatMap((c: Rgb): Rgb[] => [c, over(WHITE, sheen.top * a.sheen, c)]);

  const washes: { color: Rgb; alpha: number; }[] = spec.wash.map((w): { color: Rgb; alpha: number } => ({ color: tone(hue + w.hue, w.s, w.l), alpha: w.alpha * a.wash }));
  const page: Rgb = rgb('background');
  const sheet: Rgb[] = [page, ...washes.map((w): Rgb => over(w.color, w.alpha, page)), washes.reduce((acc: Rgb, w): Rgb => over(w.color, w.alpha, acc), page)];

  const t = (key: keyof ThemePalette): HslColor => palette[key];
  const row = (group: PairGroup, pair: string, texts: HslColor[], surfaces: Rgb[]): PairResult => ({ group, pair, ratio: lowest(texts, surfaces) });
  return [
    row('chrome', 'text on the sidebar and top bar', [t('foreground')], chrome),
    row('chrome', 'secondary text on the sidebar and top bar', [t('mutedForeground')], chrome),
    row('chrome', 'accent on the sidebar', [t('primaryAccent')], chrome),
    row('chrome', 'text on the selected row', [t('foreground')], selected),
    row('over', 'text on the header and dock', [t('foreground')], overContent),
    row('over', 'secondary text on the header and dock', [t('mutedForeground')], overContent),
    row('over', 'accent text on the header and dock', [t('primaryAccent')], overContent),
    row('float', 'text on a menu', [t('popoverForeground')], floating),
    row('float', 'secondary text on a menu', [t('mutedForeground')], floating),
    row('float', 'destructive item on a menu', [t('destructiveEmphasis')], floating),
    row('sheet', 'secondary text on the sheet', [t('mutedForeground')], sheet),
    row('sheet', 'accent text on the sheet', [t('primaryAccent')], sheet),
  ];
}

export function lowestIn(results: readonly PairResult[], group: PairGroup): number {
  return Math.min(...results.filter((r: PairResult): boolean => r.group === group).map((r: PairResult): number => r.ratio));
}
