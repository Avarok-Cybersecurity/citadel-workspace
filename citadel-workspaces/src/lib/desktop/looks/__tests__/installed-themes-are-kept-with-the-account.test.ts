/**
 * A theme a person installs for themselves is kept with their desktops on this device, read
 * through the same check each time, and a chosen style names a look or one of those themes.
 * The store runs here over a Map and locks that run in turn: nothing of a browser.
 */
import { describe, expect, it } from 'vitest';
import { deskStore, type DeskStore } from '../../desk-store';
import { BUILT_IN_LOOKS } from '../builtin';
import { FIRST_LOOK } from '../look-spec';
import { MAX_THEMES, resolveStyle, withTheme, withoutTheme, type KeptLooks } from '../kept-looks';
import { shelfThemes, type ShelfTheme } from '../shelf';
import { builtInTheme, readTheme, type ThemePackage, type ThemeRead } from '../theme-format';

const paper = (n: number = 0): ThemePackage => {
  const read: ThemeRead = readTheme({ format: 1, id: `com.example.paper${n === 0 ? '' : `-${n}`}`, name: 'Paper', about: 'Square and quiet.', base: 'ledge', tokens: { ...BUILT_IN_LOOKS.ledge.tokens, radius: 2 } });
  if (!read.ok) throw new Error(read.faults.join('; '));
  return read.theme;
};
function store(records: Map<string, unknown> = new Map<string, unknown>()): DeskStore {
  return deskStore({
    records: { keyOf: (a: bigint): string => `k${a.toString()}`, barKeyOf: (a: bigint): string => `k${a.toString()}#start-bar`, keys: (): Promise<string[]> => Promise.resolve([...records.keys()]), get: (k: string): Promise<unknown> => Promise.resolve(structuredClone(records.get(k))), put: (k: string, v: unknown): Promise<void> => { records.set(k, structuredClone(v)); return Promise.resolve(); } },
    locks: { run: <T,>(_name: string, work: () => Promise<T>): Promise<T> => work() },
    now: (): number => 1, report: (error: unknown): void => { throw error; },
  });
}

describe('the themes on the shelf', () => {
  it('are the three built-in looks and more, every one through the same check', () => {
    const shelf: ShelfTheme[] = shelfThemes();
    expect(shelf.filter((s: ShelfTheme): boolean => s.builtIn).map((s: ShelfTheme): string => s.theme.id)).toEqual(['citadel.classic', 'citadel.ledge', 'citadel.altitude']);
    expect(shelf.filter((s: ShelfTheme): boolean => !s.builtIn).map((s: ShelfTheme): string => s.theme.name)).toEqual(['Paper', 'Blueprint', 'Compact']);
  });
});

describe('an installed theme', () => {
  it('is kept for the account that installed it, and chosen with it', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).styleOf(7n).install(paper(), true);
    const kept: KeptLooks = await store(records).styleOf(7n).load();
    expect(kept).toEqual({ style: { id: 'com.example.paper', plain: false }, themes: [paper()] });
    expect(resolveStyle(kept.style ?? { id: '', plain: false }, kept.themes)).toEqual({ look: 'ledge', theme: paper() });
    expect((await store(records).styleOf(8n).load()).themes).toEqual([]);
  });
  it('installed without choosing it leaves the style as it was', async () => {
    const device: DeskStore = store();
    await device.styleOf(7n).save({ id: 'altitude', plain: true });
    await device.styleOf(7n).install(paper(), false);
    expect((await device.styleOf(7n).load()).style).toEqual({ id: 'altitude', plain: true });
  });
  it('removed, hands its desktop back to the look it stood on', async () => {
    const device: DeskStore = store();
    await device.styleOf(7n).install(paper(), true);
    await device.styleOf(7n).remove('com.example.paper');
    expect(await device.styleOf(7n).load()).toEqual({ style: { id: 'ledge', plain: false }, themes: [] });
  });
  it('that was spoiled where it is kept is left out when read, and its desktop draws the first look', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).styleOf(7n).install(paper(), true);
    type Raw = { themes: { tokens: { radius: number }; css?: string }[] };
    const raw: Raw = records.get('k7') as Raw;
    raw.themes[0].tokens.radius = 900;
    const kept: KeptLooks = await store(records).styleOf(7n).load();
    expect(kept.themes).toEqual([]);
    expect(resolveStyle(kept.style ?? { id: '', plain: false }, kept.themes)).toEqual({ look: FIRST_LOOK, theme: null });
  });
  it('is at most a dozen: the oldest goes first, never the one in use', () => {
    let looks: KeptLooks = { style: { id: 'com.example.paper-1', plain: false }, themes: [] };
    for (let n: number = 1; n <= MAX_THEMES + 2; n += 1) looks = withTheme(looks, paper(n));
    expect(looks.themes).toHaveLength(MAX_THEMES);
    expect(looks.themes[0].id).toBe('com.example.paper-1');
    expect(looks.themes.some((t: ThemePackage): boolean => t.id === 'com.example.paper-2')).toBe(false);
    expect(withTheme(looks, { ...paper(5), name: 'Newer' }).themes.filter((t: ThemePackage): boolean => t.id === 'com.example.paper-5').map((t: ThemePackage): string => t.name)).toEqual(['Newer']);
  });
  it('cannot take a built-in look\'s name', () => {
    expect((): unknown => withTheme({ style: null, themes: [] }, builtInTheme(BUILT_IN_LOOKS.ledge))).toThrow(/built-in/);
    expect(withoutTheme({ style: null, themes: [] }, 'com.example.none')).toEqual({ style: null, themes: [] });
  });
});
