/**
 * The migration: the new default reaches only those who never chose, and a theme anybody already
 * chose stays exactly as it was.
 */
import { describe, it, expect } from 'vitest';
import { PRESET_THEMES, defaultTheme, findPreset } from '../../presets';
import { serializeTheme } from '../../theme-serialization';
import type { WorkspaceTheme } from '../../theme-types';
import { deserializeAppearance, serializeThemeChoice, workspaceChoiceOf } from '../appearance-serialization';
import { deriveLook } from '../derive-material';
import { materialCssVars } from '../material-css';
import { DEFAULT_APPEARANCE, LEGACY_APPEARANCE } from '../material-types';
import { loadPersonalChoice, savePersonalChoice, PERSONAL_CHOICE_KEY, type KeyValueStore } from '../personal-choice-store';
import { NOTHING_CHOSEN, overridesAnything, parsePersonalChoice, resolveAppearance, resolveTheme, type WorkspaceChoice } from '../theme-choice';
import type { AppearanceChoice } from '@/lib/theme/material/material-types';
import type { DerivedLook } from '@/lib/theme/material/derive-material';

const metadata = (themeBytes: Uint8Array | null, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  themeBytes === null ? extra : { ...extra, theme: JSON.parse(new TextDecoder().decode(themeBytes)) as unknown };
const nord: WorkspaceTheme = findPreset('nord')!;

function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data: Record<string, string> = { ...initial };
  return { data, getItem: (k: string): string | null => data[k] ?? null, setItem: (k: string, v: string): void => { data[k] = v; }, removeItem: (k: string): void => { delete data[k]; } };
}

describe('never chose', () => {
  it('a workspace with no theme in its metadata gets textured glass + Celestial on the default palette', () => {
    const workspace: WorkspaceChoice = workspaceChoiceOf(metadata(null, { initialized: true }));
    expect(workspace).toEqual(NOTHING_CHOSEN);
    expect(resolveAppearance(workspace, {})).toEqual({ material: 'glass', strength: 'celestial' });
    expect(resolveTheme(workspace, {}, PRESET_THEMES, defaultTheme()).id).toBe('celestial');
  });

  it('no workspace at all (landing, sign-in) is the same default', () => {
    expect(resolveAppearance(workspaceChoiceOf(null), {})).toEqual(DEFAULT_APPEARANCE);
  });
});

describe('chose before materials existed', () => {
  it('a saved palette with no appearance keeps exactly what it had: classic, which writes nothing', () => {
    const workspace: WorkspaceChoice = workspaceChoiceOf(metadata(serializeTheme(nord)));
    expect(workspace.savedTheme?.id).toBe('nord');
    const choice: AppearanceChoice = resolveAppearance(workspace, {});
    expect(choice).toEqual(LEGACY_APPEARANCE);
    const look: DerivedLook = deriveLook(nord.dark, 'dark', choice);
    expect(look.palette).toBe(nord.dark);
    expect(materialCssVars(look)).toEqual({});
  });

  it('choosing the default palette is still a choice: Avarok Purple, saved, stays classic', () => {
    const workspace: WorkspaceChoice = workspaceChoiceOf(metadata(serializeTheme(defaultTheme())));
    expect(resolveAppearance(workspace, {}).material).toBe('classic');
  });
});

describe('chose with the theme manager', () => {
  it('the material and strength round-trip beside the palette', () => {
    const saved: Record<string, unknown> = metadata(serializeThemeChoice(nord, { material: 'glass', strength: 'prism' }));
    expect(deserializeAppearance(saved)).toEqual({ material: 'glass', strength: 'prism' });
    expect(resolveAppearance(workspaceChoiceOf(saved), {})).toEqual({ material: 'glass', strength: 'prism' });
  });

  it('a client from before materials still reads the palette out of the new envelope', () => {
    const envelope: { v: number; theme: { id: string; }; } = JSON.parse(new TextDecoder().decode(serializeThemeChoice(nord, { material: 'solid', strength: 'mist' }))) as { v: number; theme: { id: string } };
    expect(envelope.v).toBe(1);
    expect(envelope.theme.id).toBe('nord');
  });

  it('an old client saving a palette drops the appearance, and the workspace reads as classic, not broken', () => {
    const after: Record<string, unknown> = metadata(serializeTheme(nord));
    expect(workspaceChoiceOf(after).appearance).toBeNull();
    expect(resolveAppearance(workspaceChoiceOf(after), {}).material).toBe('classic');
  });

  it('an appearance that names no known material is ignored rather than trusted', () => {
    const saved: { theme: { v: number; theme: WorkspaceTheme; appearance: { material: string; strength: string; }; }; } = { theme: { v: 1, theme: nord, appearance: { material: 'chrome', strength: 'mist' } } };
    expect(workspaceChoiceOf(saved).appearance).toBeNull();
  });
});

describe('one person overriding', () => {
  const workspace: WorkspaceChoice = workspaceChoiceOf(metadata(serializeThemeChoice(nord, { material: 'glass', strength: 'frost' })));

  it('each field is overridden on its own, and the rest follows the workspace', () => {
    expect(resolveAppearance(workspace, { material: 'solid' })).toEqual({ material: 'solid', strength: 'frost' });
    expect(resolveAppearance(workspace, { strength: 'mist' })).toEqual({ material: 'glass', strength: 'mist' });
    expect(resolveTheme(workspace, { palette: 'dracula' }, PRESET_THEMES, defaultTheme()).id).toBe('dracula');
    expect(resolveTheme(workspace, {}, PRESET_THEMES, defaultTheme()).id).toBe('nord');
  });

  it('turning glass off for yourself survives the admin changing the workspace', () => {
    const later: WorkspaceChoice = workspaceChoiceOf(metadata(serializeThemeChoice(nord, { material: 'glass', strength: 'prism' })));
    expect(resolveAppearance(later, { material: 'classic' }).material).toBe('classic');
  });

  it('a preset that no longer exists falls back to the workspace palette', () => {
    expect(resolveTheme(workspace, { palette: 'gone' }, PRESET_THEMES, defaultTheme()).id).toBe('nord');
  });

  it('is kept per device, dropped field by field when unreadable, and removed when empty', () => {
    const store: KeyValueStore & { data: Record<string, string>; } = memoryStore();
    expect(loadPersonalChoice(store)).toEqual({});
    expect(savePersonalChoice(store, { material: 'solid', palette: 'nord' })).toBe(true);
    expect(loadPersonalChoice(store)).toEqual({ material: 'solid', palette: 'nord' });
    expect(parsePersonalChoice({ material: 'glass', strength: 'thick', palette: 7 })).toEqual({ material: 'glass' });
    expect(loadPersonalChoice(memoryStore({ [PERSONAL_CHOICE_KEY]: '{not json' }))).toEqual({});
    savePersonalChoice(store, {});
    expect(store.data[PERSONAL_CHOICE_KEY]).toBeUndefined();
    expect(overridesAnything({})).toBe(false);
    expect(overridesAnything({ strength: 'mist' })).toBe(true);
  });

  it('a device that refuses to store says so instead of throwing', () => {
    const refusing: KeyValueStore = { getItem: (): null => null, setItem: (): void => { throw new Error('quota'); }, removeItem: (): void => undefined };
    expect(savePersonalChoice(refusing, { material: 'glass' })).toBe(false);
  });
});
