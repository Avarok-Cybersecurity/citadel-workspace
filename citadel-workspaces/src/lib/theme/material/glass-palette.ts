/**
 * The glass look takes its surfaces' hue from the palette's own primary colour, so the sheet reads
 * as the same room as the tinted sidebar instead of a grey slab beside it.
 *
 * A rule, not a table: a surface with little colour of its own (up to about a third saturation,
 * which takes in Avarok's navy bubbles and Nord's blue-grey) is pulled most of the way to the
 * primary hue; one that is plainly a colour (Solarized's cream, Rosé Pine's parchment) keeps it. Lightness never changes, and a tint that would cost any text pair its
 * contrast is not applied to that surface.
 */
import type { HslColor, ThemeMode, ThemePalette } from '../theme-types';
import { contrast, hslToRgb, wrapHue } from './rgb';
import type { Rgb } from '@/lib/theme/material/rgb';

const GREY_BELOW: number = 35;
const COLOURED_ABOVE: number = 50;
const PULL: number = 0.9;
const MIN_SATURATION: Readonly<Record<ThemeMode, number>> = { dark: 30, light: 40 };
const AA: number = 4.5;

type SurfaceKey = 'background' | 'card' | 'popover' | 'surface' | 'muted' | 'accent' | 'border';
/** Hue offset from the primary, per surface: close together, so the levels stay distinguishable by lightness. */
const OFFSETS: Readonly<Record<SurfaceKey, number>> = { background: -7, card: -5, popover: -3, surface: -10, muted: -5, accent: -10, border: -12 };
const TEXT_ON: readonly (keyof ThemePalette)[] = ['foreground', 'mutedForeground', 'primaryAccent', 'destructiveEmphasis'];
const READ_ON: readonly SurfaceKey[] = ['background', 'card', 'popover', 'surface'];

function lerpHue(from: number, to: number, weight: number): number {
  const delta: number = ((to - from + 540) % 360) - 180;
  return wrapHue(from + delta * weight);
}

export function tintToward(surface: HslColor, hue: number, mode: ThemeMode): HslColor {
  const weight: number = Math.max(0, Math.min(1, (COLOURED_ABOVE - surface.s) / (COLOURED_ABOVE - GREY_BELOW))) * PULL;
  if (weight === 0) return surface;
  return { h: Math.round(lerpHue(surface.h, wrapHue(hue), weight)), s: Math.max(surface.s, MIN_SATURATION[mode]), l: surface.l };
}

function keepsItsText(palette: ThemePalette, original: HslColor, tinted: HslColor): boolean {
  return TEXT_ON.every((key: keyof ThemePalette): boolean => {
    const text: Rgb = hslToRgb(palette[key]);
    const before: number = contrast(text, hslToRgb(original));
    return contrast(text, hslToRgb(tinted)) >= Math.min(AA, before);
  });
}

export function glassPalette(palette: ThemePalette, mode: ThemeMode): ThemePalette {
  const hue: number = palette.primary.h;
  const next: ThemePalette = { ...palette };
  for (const key of Object.keys(OFFSETS) as SurfaceKey[]) {
    const tinted: HslColor = tintToward(palette[key], hue + OFFSETS[key], mode);
    const read: boolean = READ_ON.includes(key);
    if (!read || keepsItsText(palette, palette[key], tinted)) next[key] = tinted;
  }
  if (mode === 'dark') {
    // Floating glass is tinted from the page, not from the lighter card: the deeper it is, the more
    // of what is behind it can be let through before its text stops passing.
    const deep: HslColor = { ...next.background, s: Math.min(100, next.background.s + 6), l: Math.min(next.popover.l, next.background.l) };
    if (keepsItsText(palette, palette.popover, deep)) next.popover = deep;
  }
  return next;
}
