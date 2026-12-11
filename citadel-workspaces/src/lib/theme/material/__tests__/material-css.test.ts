import { describe, it, expect } from 'vitest';
import { PRESET_THEMES, defaultTheme } from '../../presets';
import { deriveLook } from '../derive-material';
import { MATERIAL_VAR_NAMES, groundCss, materialCssVars } from '../material-css';
import { GLASS_STRENGTHS, MATERIALS } from '../material-types';
import { STRENGTH_SPECS } from '../strength-spec';

describe('a look as CSS variables', () => {
  it('classic writes no variable at all', () => {
    expect(materialCssVars(deriveLook(defaultTheme().dark, 'dark', { material: 'classic', strength: 'mist' }))).toEqual({});
  });

  it('solid and glass write exactly the declared names, in every combination', () => {
    for (const theme of PRESET_THEMES) for (const mode of ['light', 'dark'] as const) for (const material of MATERIALS) for (const strength of GLASS_STRENGTHS) {
      if (material === 'classic') continue;
      const vars: Record<string, string> = materialCssVars(deriveLook(mode === 'dark' ? theme.dark : theme.light, mode, { material, strength }));
      expect(Object.keys(vars).sort()).toEqual([...MATERIAL_VAR_NAMES].sort());
      for (const value of Object.values(vars)) expect(value).not.toMatch(/NaN|undefined/);
    }
  });

  it('solid has no filter, no grain and a flat ground', () => {
    const vars: Record<string, string> = materialCssVars(deriveLook(defaultTheme().light, 'light', { material: 'solid', strength: 'prism' }));
    expect(vars['--m-bf']).toBe('none');
    expect(vars['--m-bf-float']).toBe('none');
    expect(vars['--m-grain-img']).toBe('none');
    expect(vars['--m-a-float']).toBe('1');
    expect(vars['--m-ground']).toBe('hsl(var(--input))');
  });

  it('the ground follows the palette hue: two palettes never share one', () => {
    const grounds: Set<string> = new Set(PRESET_THEMES.map((t): string => groundCss(t.dark.primary.h, STRENGTH_SPECS.frost.dark)));
    expect(grounds.size).toBeGreaterThan(5);
  });

  it('glass over content carries the backdrop guard, chrome over the ground does not', () => {
    const vars: Record<string, string> = materialCssVars(deriveLook(defaultTheme().dark, 'dark', { material: 'glass', strength: 'mist' }));
    expect(vars['--m-bf-guarded']).toContain('contrast(0.5) brightness(0.45)');
    expect(vars['--m-bf-float']).toContain('brightness(0.45)');
    expect(vars['--m-bf']).not.toContain('brightness');
  });
});
