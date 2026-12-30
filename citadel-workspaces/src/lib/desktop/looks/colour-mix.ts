/**
 * Two colours mixed the way a look's stylesheet mixes them (`color-mix(in oklab, …)`) and laid
 * over one another, so what a theme's numbers do to a surface can be worked out without a page.
 * Pure arithmetic; a colour is sRGB, each channel 0 to 1.
 */
import { toHex } from '@/lib/theme/hsl';
import type { HslColor } from '@/lib/theme/theme-types';

export type Rgb = readonly [number, number, number];
type Triple = [number, number, number];

export function rgbOf(colour: HslColor): Rgb {
  const hex: string = toHex(colour).slice(1);
  return [0, 1, 2].map((i: number): number => parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255) as Triple;
}

const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number): number => Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

function toOklab(colour: Rgb): Triple {
  const [r, g, b] = colour.map(linear) as Triple;
  const l: number = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m: number = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s: number = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromOklab([L, a, b]: Triple): Rgb {
  const l: number = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m: number = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s: number = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

/** `color-mix(in oklab, a share%, b)`. */
export function mix(a: Rgb, share: number, b: Rgb): Rgb {
  const t: number = Math.min(100, Math.max(0, share)) / 100;
  const [x, y]: [Triple, Triple] = [toOklab(a), toOklab(b)];
  return fromOklab([0, 1, 2].map((i: number): number => x[i] * t + y[i] * (1 - t)) as Triple);
}

/** `top` at `alpha` (0 to 1) drawn over `under`. */
export function over(top: Rgb, alpha: number, under: Rgb): Rgb {
  return [0, 1, 2].map((i: number): number => top[i] * alpha + under[i] * (1 - alpha)) as Triple;
}

export function luminance(colour: Rgb): number {
  const [r, g, b] = colour.map(linear) as Triple;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast between two colours, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [la, lb]: [number, number] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
