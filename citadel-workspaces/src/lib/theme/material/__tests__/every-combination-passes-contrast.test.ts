/**
 * The translucency gate. Every palette x strength x mode is derived by the same rules the app uses
 * and every text pair is measured against its worst backdrop; one below AA fails, by name.
 *
 * The negative controls are what make a pass mean something: the same measurement, with an opacity
 * taken below what the rules arrived at, must fail. A gate that cannot fail proves nothing.
 */
import { describe, it, expect } from 'vitest';
import { PRESET_THEMES } from '../../presets';
import type { ThemeMode, ThemePalette, WorkspaceTheme } from '../../theme-types';
import { deriveLook, type DerivedLook } from '../derive-material';
import { AA_TEXT, lowestIn, worstCase, type PairResult } from '../material-contrast';
import { GLASS_STRENGTHS, MATERIALS } from '../material-types';
import { STRENGTH_SPECS } from '../strength-spec';

const MODES: readonly ThemeMode[] = ['light', 'dark'];
const paletteOf = (theme: WorkspaceTheme, mode: ThemeMode): ThemePalette => (mode === 'dark' ? theme.dark : theme.light);

describe('every palette x material x strength x mode', () => {
  for (const theme of PRESET_THEMES) for (const mode of MODES) for (const strength of GLASS_STRENGTHS) {
    it(`${theme.name}, glass ${strength}, ${mode}: every text pair clears AA over its worst backdrop`, () => {
      const look: DerivedLook = deriveLook(paletteOf(theme, mode), mode, { material: 'glass', strength });
      const failing: string[] = look.pairs.filter((p: PairResult): boolean => p.ratio < AA_TEXT).map((p: PairResult): string => `${p.pair}: ${p.ratio.toFixed(2)}`);
      expect(failing).toEqual([]);
    });
  }

  it('covers all nine palettes, so a new preset cannot skip the gate', () => {
    expect(PRESET_THEMES.length).toBeGreaterThanOrEqual(9);
    expect(MATERIALS).toEqual(['classic', 'solid', 'glass']);
  });

  it('a strength asks for no more than full opacity and no less than none', () => {
    for (const theme of PRESET_THEMES) for (const mode of MODES) for (const strength of GLASS_STRENGTHS) {
      const { tokens } = deriveLook(paletteOf(theme, mode), mode, { material: 'glass', strength });
      for (const value of [tokens!.opacities.chrome, tokens!.opacities.over, tokens!.opacities.float]) {
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('negative controls: the measurement can fail', () => {
  it('with no tint at all, the bare guarded backdrop fails somewhere for every palette', () => {
    for (const theme of PRESET_THEMES) {
      const fails: boolean = MODES.some((mode: ThemeMode): boolean => {
        const look: DerivedLook = deriveLook(paletteOf(theme, mode), mode, { material: 'glass', strength: 'frost' });
        const bare = worstCase(look.palette, mode, STRENGTH_SPECS.frost[mode], { ...look.tokens!.opacities, over: 0, float: 0 }, look.tokens!.tints);
        return lowestIn(bare, 'over') < AA_TEXT || lowestIn(bare, 'float') < AA_TEXT;
      });
      expect(fails, theme.name).toBe(true);
    }
  });

  it('one step under the opacity the rules raised to fails, wherever they had to raise', () => {
    let raisedSomewhere: number = 0;
    for (const theme of PRESET_THEMES) for (const mode of MODES) for (const strength of GLASS_STRENGTHS) {
      const spec = STRENGTH_SPECS[strength][mode];
      const look: DerivedLook = deriveLook(paletteOf(theme, mode), mode, { material: 'glass', strength });
      const a = look.tokens!.opacities;
      for (const field of ['chrome', 'over', 'float'] as const) {
        if (a[field] <= spec[field]) continue;
        raisedSomewhere += 1;
        const under = worstCase(look.palette, mode, spec, { ...a, [field]: a[field] - 0.02 }, look.tokens!.tints);
        expect(lowestIn(under, field), `${theme.name} ${mode} ${strength} ${field}`).toBeLessThan(AA_TEXT);
      }
    }
    expect(raisedSomewhere).toBeGreaterThan(0);
  });
});

describe('the other two materials', () => {
  it('classic writes nothing and leaves the palette alone', () => {
    const palette: ThemePalette = PRESET_THEMES[0].dark;
    const look: DerivedLook = deriveLook(palette, 'dark', { material: 'classic', strength: 'prism' });
    expect(look.tokens).toBeNull();
    expect(look.palette).toBe(palette);
  });

  it('solid is fully opaque whatever the strength says, and keeps the palette', () => {
    for (const strength of GLASS_STRENGTHS) {
      const palette: ThemePalette = PRESET_THEMES[2].light;
      const look: DerivedLook = deriveLook(palette, 'light', { material: 'solid', strength });
      expect(look.tokens!.opacities).toMatchObject({ chrome: 1, over: 1, float: 1, sheen: 0, wash: 0 });
      expect(look.tokens!.spec).toBeNull();
      expect(look.palette).toBe(palette);
    }
  });
});
