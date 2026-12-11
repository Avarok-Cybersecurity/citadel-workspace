/**
 * A name plate, a connection mark and a screen share's labels sit on a see-through plate over
 * somebody's picture, which can be anything: a white wall, a white document, a dark room. At 70 to
 * 80 percent the plate went mid-grey over a bright picture, and in dark mode the red mute and
 * connection marks on it were under the 3:1 a mark needs, and the drawing hint's secondary text was
 * 2.9:1. The opacities are read from the source, so thinning a plate again fails here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRESET_THEMES } from '@/lib/theme/presets';
import type { HslColor, ThemeMode, ThemePalette } from '@/lib/theme/theme-types';
import { glassPalette } from '@/lib/theme/material/glass-palette';
import { BLACK, WHITE, contrast, hslToRgb, over, type Rgb } from '@/lib/theme/material/rgb';

const read = (file: string): string => readFileSync(join(process.cwd(), 'src/components/call', file), 'utf8');
const plateAlphas = (source: string): number[] => [...source.matchAll(/bg-background\/(\d+)[^'"]*backdrop-blur/g)].map((m: RegExpMatchArray): number => Number(m[1]) / 100);
const TEXT: number = 4.5;
const MARK: number = 3;

const tile: string = read('ParticipantTile.tsx');
const share: string = read('ScreenShareView.tsx');

function lowest(palette: ThemePalette, alpha: number, ink: HslColor): number {
  const plate = (behind: Rgb): Rgb => over(hslToRgb(palette.background), alpha, behind);
  return Math.min(contrast(hslToRgb(ink), plate(WHITE)), contrast(hslToRgb(ink), plate(BLACK)));
}

describe('plates over video', () => {
  it('finds the plates it is about', () => {
    expect(plateAlphas(tile)).toHaveLength(2);
    expect(plateAlphas(share)).toHaveLength(2);
    expect(tile).not.toMatch(/(MicOff|WifiOff|SignalLow)[^>]*text-destructive"/);
  });

  for (const theme of PRESET_THEMES) for (const mode of ['light', 'dark'] as ThemeMode[]) for (const look of ['as chosen', 'in glass'] as const) {
    const base: ThemePalette = mode === 'dark' ? theme.dark : theme.light;
    const palette: ThemePalette = look === 'in glass' ? glassPalette(base, mode) : base;
    it(`${theme.name}, ${mode}, ${look}: names, marks and hints read over a white picture and a black one`, () => {
      for (const alpha of plateAlphas(tile)) {
        expect(lowest(palette, alpha, palette.foreground), 'name').toBeGreaterThanOrEqual(TEXT);
        expect(lowest(palette, alpha, palette.destructiveEmphasis), 'mute and connection marks').toBeGreaterThanOrEqual(MARK);
        expect(lowest(palette, alpha, palette.primaryAccent), 'speaking mark').toBeGreaterThanOrEqual(MARK);
      }
      for (const alpha of plateAlphas(share)) {
        expect(lowest(palette, alpha, palette.foreground), 'who is sharing').toBeGreaterThanOrEqual(TEXT);
        expect(lowest(palette, alpha, palette.foreground), 'drawing hint').toBeGreaterThanOrEqual(TEXT);
      }
    });
  }

  it('the drawing hint is in the primary text colour, which every palette carries on its plate', () => {
    expect(share).toMatch(/bg-background\/90 px-2 py-1 text-xs text-foreground backdrop-blur-sm/);
  });

  it('the old opacities fail this in the default theme: the measurement can tell', () => {
    const dark: ThemePalette = PRESET_THEMES[0].dark;
    expect(lowest(dark, 0.7, dark.mutedForeground)).toBeLessThan(TEXT);
    expect(lowest(dark, 0.75, dark.destructive)).toBeLessThan(MARK);
  });
});
