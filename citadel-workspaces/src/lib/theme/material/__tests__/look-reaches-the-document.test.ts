// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { defaultTheme, findPreset } from '../../presets';
import { toCssValue } from '../../hsl';
import { serializeTheme } from '../../theme-serialization';
import { applyThemeLook, snapshotsOf } from '../apply-material';
import { workspaceChoiceOf, serializeThemeChoice } from '../appearance-serialization';
import { bootLook, bootMode } from '../boot-look';
import { DEFAULT_SNAPSHOTS } from '../default-snapshots';
import { paintResolvedLook } from '../look-painter';
import { COLOR_MODE_KEY, PAINTED_KEY, rememberedPainted } from '../look-snapshot';
import type { LookInputs } from '../look-store';
import { MATERIAL_VAR_NAMES } from '../material-css';
import type { KeyValueStore } from '../personal-choice-store';
import { rememberWorkspaceChoice, rememberedWorkspaceChoice } from '../workspace-memory';
import type { WorkspaceTheme } from '@/lib/theme/theme-types';
import type { LookSnapshots } from '@/lib/theme/material/look-snapshot';

const meta = (bytes: Uint8Array): Record<string, unknown> => ({ theme: JSON.parse(new TextDecoder().decode(bytes)) as unknown });
function memory(initial: Record<string, string> = {}): KeyValueStore {
  const data: Record<string, string> = { ...initial };
  return { getItem: (k: string): string | null => data[k] ?? null, setItem: (k: string, v: string): void => { data[k] = v; }, removeItem: (k: string): void => { delete data[k]; } };
}
const inputs = (patch: Partial<LookInputs>): LookInputs => ({ workspace: null, previewTheme: null, previewAppearance: null, personal: {}, ...patch });
let el: HTMLElement;
beforeEach(() => { el = document.createElement('div'); });

describe('a look on the document', () => {
  it('glass writes its attributes, every variable, and the tinted palette', () => {
    applyThemeLook(defaultTheme(), 'dark', { material: 'glass', strength: 'mist' }, el);
    expect(el.dataset.material).toBe('glass');
    expect(el.dataset.glass).toBe('mist');
    for (const name of MATERIAL_VAR_NAMES) expect(el.style.getPropertyValue(name), name).not.toBe('');
    expect(el.style.getPropertyValue('--background')).not.toBe('235 18% 13%');
    expect(el.style.getPropertyValue('--m-chrome-color')).not.toBe('');
  });

  it('classic after glass leaves no material variable behind and restores the palette exactly', () => {
    applyThemeLook(defaultTheme(), 'dark', { material: 'glass', strength: 'prism' }, el);
    applyThemeLook(defaultTheme(), 'dark', { material: 'classic', strength: 'prism' }, el);
    expect(el.dataset.material).toBe('classic');
    expect(el.dataset.glass).toBeUndefined();
    for (const name of [...MATERIAL_VAR_NAMES, '--m-chrome-color']) expect(el.style.getPropertyValue(name), name).toBe('');
    expect(el.style.getPropertyValue('--background')).toBe(toCssValue(defaultTheme().dark.background));
    expect(el.style.getPropertyValue('--radius')).toBe('0.75rem');
  });

  it('solid keeps the palette and says so with one attribute', () => {
    applyThemeLook(findPreset('nord')!, 'light', { material: 'solid', strength: 'frost' }, el);
    expect(el.dataset.material).toBe('solid');
    expect(el.dataset.glass).toBeUndefined();
    expect(el.style.getPropertyValue('--m-a-chrome')).toBe('1');
    expect(el.style.getPropertyValue('--primary')).toBe(toCssValue(findPreset('nord')!.light.primary));
  });
});

describe("the browser's own chrome", () => {
  it('takes the ground under the top bar, not the sheet, and goes back to the page colour in classic', () => {
    const tag: HTMLMetaElement = document.createElement('meta');
    tag.name = 'theme-color';
    document.head.appendChild(tag);
    const root: HTMLElement = document.documentElement;
    applyThemeLook(defaultTheme(), 'dark', { material: 'glass', strength: 'mist' }, root);
    const glass: string = tag.content;
    expect(glass).toMatch(/^#[0-9a-f]{6}$/i);
    applyThemeLook(defaultTheme(), 'dark', { material: 'classic', strength: 'mist' }, root);
    expect(tag.content.toLowerCase()).toBe('#101014');
    expect(glass.toLowerCase()).not.toBe('#101014');
    root.removeAttribute('style');
    delete root.dataset.material;
    tag.remove();
  });
});

describe('before the first paint, with the rules not loaded', () => {
  it('a device that has painted nothing else paints the compiled-in default for its mode', () => {
    expect(bootLook(memory(), false, el)).toBe(DEFAULT_SNAPSHOTS.dark);
    expect(el.dataset.material).toBe('glass');
    expect(el.dataset.glass).toBe('celestial');
    expect(bootLook(memory({ [COLOR_MODE_KEY]: 'light' }), true, el)).toBe(DEFAULT_SNAPSHOTS.light);
    expect(el.style.getPropertyValue('--background')).toBe(DEFAULT_SNAPSHOTS.light.vars['--background']);
  });

  it('paints exactly what the rules painted last time, in either mode: no flash for another look', () => {
    const store: KeyValueStore = memory();
    const nord: WorkspaceTheme = findPreset('nord')!;
    const painted: LookSnapshots = paintResolvedLook(inputs({ workspace: workspaceChoiceOf(meta(serializeThemeChoice(nord, { material: 'glass', strength: 'frost' }))), personal: { material: 'solid' } }), 'light', store, el);
    expect(painted).toEqual(snapshotsOf(nord, { material: 'solid', strength: 'frost' }));

    for (const mode of ['light', 'dark'] as const) {
      const fresh: HTMLElement = document.createElement('div');
      store.setItem(COLOR_MODE_KEY, mode);
      expect(bootLook(store, false, fresh)).toEqual(painted[mode]);
      expect(fresh.dataset.material).toBe('solid');
      expect(fresh.style.getPropertyValue('--primary')).toBe(toCssValue(nord[mode].primary));
    }
  });

  it('a workspace whose theme predates materials boots classic: no glass over a chosen theme', () => {
    const store: KeyValueStore = memory();
    paintResolvedLook(inputs({ workspace: workspaceChoiceOf(meta(serializeTheme(findPreset('dracula')!))) }), 'dark', store, el);
    const fresh: HTMLElement = document.createElement('div');
    bootLook(store, false, fresh);
    expect(fresh.dataset.material).toBe('classic');
    expect(fresh.style.getPropertyValue('--m-a-chrome')).toBe('');
  });

  it('a preview is painted but never remembered', () => {
    const store: KeyValueStore = memory();
    paintResolvedLook(inputs({ previewAppearance: { material: 'glass', strength: 'prism' } }), 'dark', store, el);
    expect(el.dataset.glass).toBe('prism');
    expect(store.getItem(PAINTED_KEY)).toBeNull();
  });

  it('an unreadable memory falls back to the default instead of painting half a look', () => {
    expect(rememberedPainted(memory({ [PAINTED_KEY]: '{' }))).toBeNull();
    expect(rememberedPainted(memory({ [PAINTED_KEY]: JSON.stringify({ light: { material: 'glass', vars: {} } }) }))).toBeNull();
    expect(rememberedPainted(memory({ [PAINTED_KEY]: JSON.stringify({ light: { material: 'x', vars: {} }, dark: { material: 'glass', vars: {} } }) }))).toBeNull();
    expect(bootLook(memory({ [PAINTED_KEY]: 'nonsense' }), false, el)).toBe(DEFAULT_SNAPSHOTS.dark);
  });

  it('the workspace is remembered until it has no theme, and a corrupt memory reads as none', () => {
    const store: KeyValueStore = memory();
    rememberWorkspaceChoice(store, workspaceChoiceOf(meta(serializeTheme(findPreset('nord')!))));
    expect(rememberedWorkspaceChoice(store).savedTheme?.id).toBe('nord');
    rememberWorkspaceChoice(store, workspaceChoiceOf(null));
    expect(rememberedWorkspaceChoice(store).savedTheme).toBeNull();
    expect(rememberedWorkspaceChoice(memory({ 'citadel:look-workspace': '{' })).savedTheme).toBeNull();
  });

  it('system mode follows the device', () => {
    expect(bootMode(memory({ [COLOR_MODE_KEY]: 'system' }), true)).toBe('dark');
    expect(bootMode(memory({ [COLOR_MODE_KEY]: 'system' }), false)).toBe('light');
    expect(bootMode(memory(), false)).toBe('dark');
  });
});
