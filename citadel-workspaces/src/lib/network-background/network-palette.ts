/**
 * The network background's colours, from the theme's own tokens: lines in the link colour, points
 * in the text colour, hubs in the accent (lavender at night, purple by day). Nothing here is a
 * colour of its own; only how strongly each token is laid over the ground, per mode.
 *
 * By day the same tokens are dark on a light ground, so they are laid on more thinly: visible, but
 * quieter than at night. Behind the page's text column every alpha is scaled down to `quiet`, and
 * the contrast suite proves that even the strongest mark there keeps the text above WCAG AA.
 */
import type { HslColor, ThemeMode } from '@/lib/theme/theme-types';
import { fromHex, toHex, toCssValue } from '@/lib/theme/hsl';

/** The theme tokens the background is drawn from. */
export interface NetworkTokens {
  background: HslColor;
  foreground: HslColor;
  primaryAccent: HslColor;
  link: HslColor;
}

export interface NetworkStrength {
  line: number;
  node: number;
  hub: number;
  /** Hub glow radius in CSS px. */
  glowPx: number;
  /** The share of full strength left behind the text column. */
  quiet: number;
}

export const NETWORK_STRENGTH: Readonly<Record<ThemeMode, Readonly<NetworkStrength>>> = {
  dark: { line: 0.32, node: 0.7, hub: 0.95, glowPx: 10, quiet: 0.2 },
  light: { line: 0.3, node: 0.32, hub: 0.6, glowPx: 6, quiet: 0.25 },
};

export interface NetworkPalette {
  /** `H S% L%` of each mark, to be completed with an alpha: `hsl(${line} / a)`. */
  line: string;
  node: string;
  hub: string;
  strength: NetworkStrength;
}

export function networkPalette(tokens: NetworkTokens, mode: ThemeMode): NetworkPalette {
  return {
    line: toCssValue(tokens.link),
    node: toCssValue(tokens.foreground),
    hub: toCssValue(tokens.primaryAccent),
    strength: NETWORK_STRENGTH[mode],
  };
}

export function withAlpha(channels: string, alpha: number): string {
  return `hsl(${channels} / ${alpha.toFixed(3)})`;
}

function channels(color: HslColor): [number, number, number] {
  const hex: string = toHex(color);
  return [1, 3, 5].map((at: number): number => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

/** `top` laid over `ground` at `alpha`, as the canvas composites it. */
export function composite(ground: HslColor, top: HslColor, alpha: number): HslColor {
  const g: [number, number, number] = channels(ground);
  const t: [number, number, number] = channels(top);
  const mixed: string = g
    .map((value: number, i: number): string => Math.round(value + (t[i] - value) * alpha).toString(16).padStart(2, '0'))
    .join('');
  const color: HslColor | null = fromHex(`#${mixed}`);
  if (color === null) throw new Error(`composite produced an unparseable colour #${mixed}`);
  return color;
}

/**
 * The grounds a reader can meet behind the text column: the bare ground, and each mark at its
 * strongest there (a hub's dot at full quiet alpha, a line between touching points, a plain point).
 */
export function quietGrounds(tokens: NetworkTokens, mode: ThemeMode): HslColor[] {
  const s: NetworkStrength = NETWORK_STRENGTH[mode];
  return [
    tokens.background,
    composite(tokens.background, tokens.primaryAccent, s.hub * s.quiet),
    composite(tokens.background, tokens.link, s.line * s.quiet),
    composite(tokens.background, tokens.foreground, s.node * s.quiet),
  ];
}
