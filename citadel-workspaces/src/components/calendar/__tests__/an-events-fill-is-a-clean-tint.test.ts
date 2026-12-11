/**
 * An event's fill is a solid, pale tint of its calendar's colour. Drawn as a tenth of the colour over
 * whatever was behind, amber over a lilac page came out a muddy brown-grey. The words on it stay readable.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TINT_CHIP } from '../tints';
import { contrastRatio, fromCssValue } from '@/lib/theme/hsl';
import type { HslColor } from '@/lib/theme/theme-types';
import { AA_NON_TEXT, AA_TEXT, readThemeTokens, token, type ThemeName } from '@/test-utils/token-contrast';
import type { Tint } from '@/lib/calendar/sources/calendar-sources';

const CALENDAR: string = readFileSync('src/components/calendar/calendar.css', 'utf8');
const THEMES: ThemeName[] = ['light', 'dark'];
const TINTS: Tint[] = Object.keys(TINT_CHIP) as Tint[];

/** A calendar token's value: the light one is declared first. */
function calendar(name: string, theme: ThemeName): HslColor {
  const found: HslColor | null = fromCssValue([...CALENDAR.matchAll(new RegExp(`--${name}:\\s*([^;]+);`, 'g'))][THEMES.indexOf(theme)]?.[1] ?? '');
  if (found === null) throw new Error(`--${name} has no ${theme} value`);
  return found;
}

const contrast = (a: HslColor, b: HslColor): number => contrastRatio(a, b);

describe("an event's fill", () => {
  it.each(TINTS)('%s is drawn solid, so nothing behind it can grey it', (tint: Tint) => {
    expect(TINT_CHIP[tint].split(' ')).toContain(`bg-calendar-wash-${tint}`);
    expect(TINT_CHIP[tint]).not.toMatch(/bg-\S+\//);
  });

  it.each(THEMES)('carries every word at 4.5:1 and its edge at 3:1 in %s', (theme: ThemeName) => {
    const app: Readonly<Record<string, HslColor>> = readThemeTokens(theme);
    for (const tint of TINTS) {
      const wash: HslColor = calendar(`calendar-wash-${tint}`, theme);
      for (const words of ['foreground', 'muted-foreground', 'destructive-emphasis']) expect(contrast(token(app, words), wash), `${words} on ${tint}`).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(calendar(`calendar-${tint}`, theme), wash), `${tint}'s edge`).toBeGreaterThanOrEqual(AA_NON_TEXT);
    }
  });

  it('is pale and coloured in light, never grey', () => {
    for (const tint of TINTS) {
      const wash: HslColor = calendar(`calendar-wash-${tint}`, 'light');
      expect(wash.s, tint).toBeGreaterThanOrEqual(60);
      expect(wash.l, tint).toBeGreaterThanOrEqual(88);
    }
  });
});
