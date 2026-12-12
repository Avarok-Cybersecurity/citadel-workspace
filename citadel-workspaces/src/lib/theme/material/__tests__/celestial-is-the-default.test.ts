/**
 * Owner, 2026-12-11: "Yes, a new colour scheme, but, it too becomes the default so we have variety".
 * Celestial glass reaches everyone who never chose; anything somebody saved stays as it was, and
 * the looks that shipped before it paint exactly as they did.
 */
import { describe, it, expect } from 'vitest';
import { PRESET_THEMES, defaultTheme, findPreset } from '../../presets';
import { serializeTheme, validateTheme } from '../../theme-serialization';
import { setToken } from '../../theme-editing';
import type { HslColor, ThemePalette, WorkspaceTheme } from '../../theme-types';
import { snapshotsOf } from '../apply-material';
import { serializeThemeChoice, workspaceChoiceOf } from '../appearance-serialization';
import { deriveLook, type DerivedLook } from '../derive-material';
import type { LookSnapshots } from '../look-snapshot';
import { strengthCaveat } from '../look-labels';
import { materialCssVars } from '../material-css';
import { DEFAULT_APPEARANCE, GLASS_STRENGTHS } from '../material-types';
import { loadPersonalChoice, savePersonalChoice, type KeyValueStore } from '../personal-choice-store';
import { NOTHING_CHOSEN, resolveAppearance, resolveTheme, type PersonalChoice, type WorkspaceChoice } from '../theme-choice';
import { MIST_AS_IT_SHIPPED } from './mist-as-it-shipped';

const avarok: WorkspaceTheme = findPreset('avarok-purple')!;
const celestial: WorkspaceTheme = findPreset('celestial')!;
const metadataWith = (bytes: Uint8Array): Record<string, unknown> => ({ initialized: true, theme: JSON.parse(new TextDecoder().decode(bytes)) as unknown });

function memoryStore(): KeyValueStore {
  const data: Record<string, string> = {};
  return { getItem: (k: string): string | null => data[k] ?? null, setItem: (k: string, v: string): void => { data[k] = v; }, removeItem: (k: string): void => { delete data[k]; } };
}

describe('who gets Celestial', () => {
  it('a workspace that never chose, with no override, gets Celestial glass on the Celestial palette', () => {
    expect(resolveAppearance(NOTHING_CHOSEN, {})).toEqual({ material: 'glass', strength: 'celestial' });
    expect(resolveTheme(NOTHING_CHOSEN, {}, PRESET_THEMES, defaultTheme()).id).toBe('celestial');
    expect(DEFAULT_APPEARANCE).toEqual({ material: 'glass', strength: 'celestial' });
  });

  it('a person who saved Mist on Avarok Purple keeps it across a reload', () => {
    const store: KeyValueStore = memoryStore();
    expect(savePersonalChoice(store, { palette: 'avarok-purple', strength: 'mist' })).toBe(true);
    const personal: PersonalChoice = loadPersonalChoice(store);
    expect(resolveAppearance(NOTHING_CHOSEN, personal)).toEqual({ material: 'glass', strength: 'mist' });
    expect(resolveTheme(NOTHING_CHOSEN, personal, PRESET_THEMES, defaultTheme()).id).toBe('avarok-purple');
  });

  it('a workspace that saved Mist with the theme manager keeps Mist and its palette', () => {
    const workspace: WorkspaceChoice = workspaceChoiceOf(metadataWith(serializeThemeChoice(avarok, { material: 'glass', strength: 'mist' })));
    expect(resolveAppearance(workspace, {})).toEqual({ material: 'glass', strength: 'mist' });
    expect(resolveTheme(workspace, {}, PRESET_THEMES, defaultTheme()).id).toBe('avarok-purple');
  });

  it('a palette saved before materials existed stays classic and keeps its palette', () => {
    const workspace: WorkspaceChoice = workspaceChoiceOf(metadataWith(serializeTheme(avarok)));
    expect(resolveAppearance(workspace, {}).material).toBe('classic');
    expect(resolveTheme(workspace, {}, PRESET_THEMES, defaultTheme()).id).toBe('avarok-purple');
  });

  it('a person who overrode only the palette keeps it, and takes the new default glass', () => {
    expect(resolveTheme(NOTHING_CHOSEN, { palette: 'nord' }, PRESET_THEMES, defaultTheme()).id).toBe('nord');
    expect(resolveAppearance(NOTHING_CHOSEN, { palette: 'nord' })).toEqual({ material: 'glass', strength: 'celestial' });
  });

  it('Mist, Frost and Prism are all still offered beside Celestial', () => {
    expect(GLASS_STRENGTHS).toEqual(['celestial', 'mist', 'frost', 'prism']);
  });
});

describe('the looks that shipped before Celestial', () => {
  const now: LookSnapshots = snapshotsOf(avarok, { material: 'glass', strength: 'mist' });
  for (const mode of ['light', 'dark'] as const) {
    it(`Mist on Avarok Purple, ${mode}, paints every value it painted before`, () => {
      const before: Record<string, string> = MIST_AS_IT_SHIPPED[mode].vars;
      const changed: string[] = Object.entries(before).filter(([name, value]: [string, string]): boolean => now[mode].vars[name] !== value).map(([name]: [string, string]): string => name);
      expect(changed).toEqual([]);
    });
  }
});

describe('what Celestial glass is', () => {
  it('keeps its surfaces neutral instead of pulling them toward the purple', () => {
    for (const mode of ['light', 'dark'] as const) {
      const palette: ThemePalette = mode === 'dark' ? celestial.dark : celestial.light;
      const look: DerivedLook = deriveLook(palette, mode, { material: 'glass', strength: 'celestial' });
      expect(look.palette.background).toEqual(palette.background);
      expect(look.palette.card).toEqual(palette.card);
    }
  });

  it('blurs bars 16px and floating layers 28px at saturate 1.7, with 22px panels', () => {
    const vars: Record<string, string> = materialCssVars(deriveLook(celestial.dark, 'dark', { material: 'glass', strength: 'celestial' }));
    expect(vars['--m-bf']).toBe('blur(16px) saturate(1.7)');
    expect(vars['--m-bf-float']).toMatch(/^blur\(28px\) saturate\(1\.7\) /);
    expect(vars['--m-r-panel']).toBe('22px');
    expect(vars['--m-r-float']).toBe('14px');
    expect(vars['--m-r-dialog']).toBe('22px');
  });

  it('lays a faint 48px lattice over a near-black ground lit purple from the upper left and glacier from the lower right', () => {
    const ground: string = materialCssVars(deriveLook(celestial.dark, 'dark', { material: 'glass', strength: 'celestial' }))['--m-ground'];
    expect(ground).toContain('0 0 / 48px 48px');
    expect(ground).toMatch(/radial-gradient\(70% 60% at 0% 0%, hsl\(256 45% 45% \/ 0\.42\)/);
    expect(ground).toMatch(/radial-gradient\(60% 55% at 100% 100%, hsl\(199 95% 74% \/ 0\.16\)/);
    expect(ground.endsWith('hsl(240 9% 2%)')).toBe(true);
  });

  it('Mist draws no lattice', () => {
    const ground: string = materialCssVars(deriveLook(avarok.dark, 'dark', { material: 'glass', strength: 'mist' }))['--m-ground'];
    expect(ground).not.toContain('48px');
  });

  it('gives links and read ticks glacier blue, and Avarok Purple keeps its accent there', () => {
    expect(celestial.dark.link).toEqual({ h: 199, s: 95, l: 74 });
    expect(celestial.light.link).toEqual({ h: 202, s: 88, l: 35 });
    expect(avarok.dark.link).toEqual(avarok.dark.primaryAccent);
  });

  it('as the default, is drawn as asked: no "more opaque than usual" caveat on its own palette', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(strengthCaveat(deriveLook(mode === 'dark' ? celestial.dark : celestial.light, mode, DEFAULT_APPEARANCE))).toBeNull();
    }
  });
});

describe('the link colour', () => {
  it('a palette saved before links had their own colour draws them in its accent', () => {
    const { link: _dropped, ...oldLight } = avarok.light;
    const { link: _droppedDark, ...oldDark } = avarok.dark;
    const restored: WorkspaceTheme | null = validateTheme({ ...avarok, light: oldLight, dark: oldDark });
    expect(restored?.light.link).toEqual(avarok.light.primaryAccent);
    expect(restored?.dark.link).toEqual(avarok.dark.primaryAccent);
  });

  it('editing the accent moves links that followed it, and leaves a link colour of its own alone', () => {
    const teal: HslColor = { h: 180, s: 60, l: 40 };
    expect(setToken({ ...avarok, isPreset: false }, 'dark', 'primaryAccent', teal).dark.link).toEqual(teal);
    expect(setToken({ ...celestial, isPreset: false }, 'dark', 'primaryAccent', teal).dark.link).toEqual(celestial.dark.link);
  });
});
