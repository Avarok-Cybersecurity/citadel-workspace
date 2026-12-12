/**
 * Colour arithmetic for translucent surfaces: what a tint at some opacity actually paints over a
 * given backdrop, and how readable text is on the result. Pure; sRGB compositing, as browsers do.
 */
import type { HslColor, ThemeMode } from '../theme-types';

/** sRGB channels, 0..255, not rounded. */
export type Rgb = readonly [number, number, number];

export const WHITE: Rgb = [255, 255, 255];
export const BLACK: Rgb = [0, 0, 0];

export function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

export function hslToRgb({ h, s, l }: HslColor): Rgb {
  const sat: number = s / 100;
  const lig: number = l / 100;
  const k = (n: number): number => (n + wrapHue(h) / 30) % 12;
  const a: number = sat * Math.min(lig, 1 - lig);
  const f = (n: number): number => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** `fg` painted at `alpha` over `bg`. */
export function over(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [fg[0] * alpha + bg[0] * (1 - alpha), fg[1] * alpha + bg[1] * (1 - alpha), fg[2] * alpha + bg[2] * (1 - alpha)];
}

export function luminance(color: Rgb): number {
  const lin = (v: number): number => {
    const c: number = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(color[0]) + 0.7152 * lin(color[1]) + 0.0722 * lin(color[2]);
}

/** WCAG contrast ratio, 1..21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la: number = luminance(a);
  const lb: number = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * The backdrop guard: `contrast()` then `brightness()` applied by `backdrop-filter` to whatever is
 * behind glass that sits over content. It bounds the backdrop before the tint goes on, which is
 * what lets a header pass AA over a white image in dark mode.
 */
export interface BackdropGuard {
  contrast: number;
  brightness: number;
}

export const BACKDROP_GUARD: Readonly<Record<ThemeMode, BackdropGuard>> = {
  dark: { contrast: 0.5, brightness: 0.45 },
  light: { contrast: 0.5, brightness: 1.3 },
};

export function guarded(color: Rgb, guard: BackdropGuard): Rgb {
  const one = (v: number): number => Math.max(0, Math.min(1, ((v / 255 - 0.5) * guard.contrast + 0.5) * guard.brightness)) * 255;
  return [one(color[0]), one(color[1]), one(color[2])];
}
