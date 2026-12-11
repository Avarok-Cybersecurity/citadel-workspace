import { describe, it, expect } from 'vitest';
import { AVATAR_SWATCHES, personAvatarSwatch, usernameAvatarColor, type AvatarSwatch } from '../avatar-color';
import { contrastRatio, fromHex } from '@/lib/theme/hsl';
import type { HslColor } from '@/lib/theme/theme-types';
import { AA_TEXT } from '@/test-utils/token-contrast';

/**
 * Every person's initials are readable on their own circle: WCAG AA for text (4.5:1).
 *
 * Fill and ink are both literal hex, so one ratio per swatch holds in the light and the dark
 * theme alike; the harness's initialsAreReadable check measures the painted pair in both.
 */
const parse = (hex: string): HslColor => {
  const colour: HslColor | null = fromHex(hex);
  if (colour === null) throw new Error(`not a hex colour: ${hex}`);
  return colour;
};

const swatchContrast = (swatch: AvatarSwatch): number => contrastRatio(parse(swatch.fill), parse(swatch.ink));

describe('avatar swatches', () => {
  it.each(AVATAR_SWATCHES.map((s: AvatarSwatch) => [s.fill, s] as const))('%s carries initials at AA', (_fill: string, swatch: AvatarSwatch) => {
    expect(swatchContrast(swatch)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('catches a swatch whose ink fails (negative control: white on amber)', () => {
    expect(swatchContrast({ fill: '#F59E0B', ink: '#FFFFFF' })).toBeLessThan(AA_TEXT);
  });
});

describe('personAvatarSwatch', () => {
  const ids: readonly string[] = ['ada', 'grace', 'alan', 'katherine', 'margaret', '12345', 'zoë'];

  it('gives one person one swatch, every time', () => {
    for (const id of ids) expect(personAvatarSwatch(id)).toBe(personAvatarSwatch(id));
  });

  it('is the colour their document cursor wears', () => {
    for (const id of ids) expect(usernameAvatarColor(id)).toBe(personAvatarSwatch(id).fill);
  });

  it('spreads people over the whole palette', () => {
    const used: Set<string> = new Set(Array.from({ length: 200 }, (_: unknown, i: number) => personAvatarSwatch(`member-${i}`).fill));
    expect(used.size).toBe(AVATAR_SWATCHES.length);
  });
});
