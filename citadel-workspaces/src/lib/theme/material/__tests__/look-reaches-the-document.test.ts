// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { defaultTheme, findPreset } from '../../presets';
import { toCssValue } from '../../hsl';
import { serializeTheme } from '../../theme-serialization';
import { applyThemeLook, clearLook } from '../apply-material';
import { bootLook, bootMode, rememberWorkspaceChoice, rememberedWorkspaceChoice, COLOR_MODE_KEY } from '../boot-look';
import { workspaceChoiceOf, serializeThemeChoice } from '../appearance-serialization';
import { MATERIAL_VAR_NAMES } from '../material-css';
import { PERSONAL_CHOICE_KEY, type KeyValueStore } from '../personal-choice-store';

const meta = (bytes: Uint8Array): Record<string, unknown> => ({ theme: JSON.parse(new TextDecoder().decode(bytes)) as unknown });
function memory(initial: Record<string, string> = {}): KeyValueStore {
  const data: Record<string, string> = { ...initial };
  return { getItem: (k: string): string | null => data[k] ?? null, setItem: (k: string, v: string): void => { data[k] = v; }, removeItem: (k: string): void => { delete data[k]; } };
}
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
    expect(el.style.getPropertyValue('--background')).toBe('235 18% 13%');
  });

  it('solid keeps the palette and says so with one attribute', () => {
    applyThemeLook(findPreset('nord')!, 'light', { material: 'solid', strength: 'frost' }, el);
    expect(el.dataset.material).toBe('solid');
    expect(el.dataset.glass).toBeUndefined();
    expect(el.style.getPropertyValue('--m-a-chrome')).toBe('1');
    clearLook(el);
    expect(el.dataset.material).toBeUndefined();
  });
});

describe("the browser's own chrome", () => {
  it('takes the ground under the top bar, not the sheet, and goes back to the page colour in classic', () => {
    const meta: HTMLMetaElement = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
    const root: HTMLElement = document.documentElement;
    applyThemeLook(defaultTheme(), 'dark', { material: 'glass', strength: 'mist' }, root);
    const glass: string = meta.content;
    expect(glass).toMatch(/^#[0-9a-f]{6}$/i);
    applyThemeLook(defaultTheme(), 'dark', { material: 'classic', strength: 'mist' }, root);
    expect(meta.content.toLowerCase()).toBe('#1b1c27');
    expect(glass.toLowerCase()).not.toBe('#1b1c27');
    clearLook(root);
    meta.remove();
  });
});

describe('before the first paint', () => {
  it('a device that remembers nothing paints the default: glass, Mist, dark', () => {
    const look = bootLook(memory(), false, el);
    expect(look.choice).toEqual({ material: 'glass', strength: 'mist' });
    expect(look.mode).toBe('dark');
    expect(el.dataset.material).toBe('glass');
  });

  it('paints the remembered workspace choice and the person\'s override, not the default', () => {
    const store = memory();
    rememberWorkspaceChoice(store, workspaceChoiceOf(meta(serializeThemeChoice(findPreset('nord')!, { material: 'glass', strength: 'frost' }))));
    store.setItem(PERSONAL_CHOICE_KEY, JSON.stringify({ material: 'solid' }));
    store.setItem(COLOR_MODE_KEY, 'light');
    const look = bootLook(store, true, el);
    expect(look.choice).toEqual({ material: 'solid', strength: 'frost' });
    expect(look.mode).toBe('light');
    expect(el.style.getPropertyValue('--primary')).toBe(toCssValue(findPreset('nord')!.light.primary));
  });

  it('a workspace whose theme predates materials boots classic: no flash of glass over a chosen theme', () => {
    const store = memory();
    rememberWorkspaceChoice(store, workspaceChoiceOf(meta(serializeTheme(findPreset('dracula')!))));
    bootLook(store, false, el);
    expect(el.dataset.material).toBe('classic');
  });

  it('forgets the workspace when it has no theme, and survives a corrupt memory', () => {
    const store = memory();
    rememberWorkspaceChoice(store, workspaceChoiceOf(meta(serializeTheme(findPreset('nord')!))));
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
