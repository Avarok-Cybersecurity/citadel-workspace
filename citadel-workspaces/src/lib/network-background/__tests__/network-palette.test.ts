/**
 * The background is drawn from the theme's tokens, and behind the page's text column it is quiet
 * enough that every text colour there keeps WCAG AA (4.5:1) over the strongest mark it can meet,
 * in both of Celestial's modes.
 */
import { describe, it, expect } from 'vitest';
import { CELESTIAL_DARK, CELESTIAL_LIGHT } from '@/lib/theme/preset-celestial';
import { contrastRatio } from '@/lib/theme/hsl';
import type { HslColor, ThemeMode, ThemePalette } from '@/lib/theme/theme-types';
import { composite, networkPalette, quietGrounds, withAlpha, NETWORK_STRENGTH, type NetworkPalette, type NetworkTokens } from '../network-palette';

const tokensOf = (p: ThemePalette): NetworkTokens => ({ background: p.background, foreground: p.foreground, primaryAccent: p.primaryAccent, link: p.link });
const MODES: [ThemeMode, ThemePalette][] = [['dark', CELESTIAL_DARK], ['light', CELESTIAL_LIGHT]];

describe('network palette', () => {
  it('takes every colour from a token', () => {
    const palette: NetworkPalette = networkPalette(tokensOf(CELESTIAL_DARK), 'dark');
    expect(palette.hub).toBe('254 76% 75%');
    expect(palette.line).toBe('199 95% 74%');
    expect(withAlpha(palette.hub, 0.5)).toBe('hsl(254 76% 75% / 0.500)');
  });

  it('is laid on more thinly by day than at night', () => {
    expect(NETWORK_STRENGTH.light.node).toBeLessThan(NETWORK_STRENGTH.dark.node);
    expect(NETWORK_STRENGTH.light.hub).toBeLessThan(NETWORK_STRENGTH.dark.hub);
  });

  it('composites like a canvas: none is the ground, all is the mark', () => {
    const ground: HslColor = CELESTIAL_DARK.background;
    expect(contrastRatio(composite(ground, CELESTIAL_DARK.link, 0), ground)).toBeCloseTo(1, 1);
    expect(contrastRatio(composite(ground, CELESTIAL_DARK.link, 1), CELESTIAL_DARK.link)).toBeCloseTo(1, 1);
  });

  it.each(MODES)('keeps the text column readable over the quiet network (%s)', (mode: ThemeMode, palette: ThemePalette) => {
    const texts: HslColor[] = [palette.foreground, palette.mutedForeground, palette.primaryAccent];
    const worst: number = Math.min(...quietGrounds(tokensOf(palette), mode).flatMap((g: HslColor) => texts.map((t: HslColor) => contrastRatio(t, g))));
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
});
