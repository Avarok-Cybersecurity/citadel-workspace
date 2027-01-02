import { describe, expect, it } from 'vitest';
import type { Menu } from '@/lib/citadel-apps/sdk/generated/Menu';
import type { MenuRow } from '@/lib/citadel-apps/sdk/generated/MenuRow';
import { keysOf, readMenus, rowPressed, type KeyPressed, type MenusRead } from '../app-menus';
import type { BarItem } from '../bar-menus';

const row = (id: string, more: Partial<MenuRow> = {}): MenuRow => ({ id, label: id, keys: null, mark: 'none', enabled: true, note: null, role: null, ...more });
const file = (rows: Menu['rows'] = [{ row: row('save', { label: 'Save', keys: 'Mod+S' }) }], more: Partial<Menu> = {}): Menu => ({ id: 'file', label: 'File', rows, ...more });
const read = (menus: Menu[], title: string | null = null): MenusRead => readMenus({ title, menus }, 'Notepad');
const refused = (r: MenusRead): unknown => (r.ok ? null : r.refused);

describe("an app's menus", () => {
  it('become rows of the bar that go back to the app', () => {
    const r: MenusRead = read([file([{ row: row('save', { label: 'Save', keys: 'Mod+S' }) }, 'line', { more: { id: 'size', label: 'Size', rows: [{ row: row('big', { mark: 'radio', enabled: false }) }] } }])], 'Untitled');
    expect(r).toEqual({ ok: true, is: { title: 'Untitled', menus: [{ id: 'app-file', label: 'File', rows: [
      { kind: 'item', id: 'app-file-save', label: 'Save', keys: ['Mod', 'S'], mark: 'none', note: null, off: null, do: { kind: 'app', menu: 'file', row: 'save', role: null } },
      { kind: 'line' },
      { kind: 'more', id: 'app-file-size', label: 'Size', rows: [expect.objectContaining({ id: 'app-file-big', mark: 'radio', off: '' })] },
    ] }] } });
  });

  it.each([
    ['too many menus', Array.from({ length: 13 }, (_, i: number): Menu => file(undefined, { id: `m${i}`, label: `M${i}` })), { limit: 'menus' }],
    ['too many rows', [file(Array.from({ length: 41 }, (_, i: number) => ({ row: row(`r${i}`) })))], { limit: 'menus' }],
    ['too many rows inside one', [file([{ more: { id: 'in', label: 'In', rows: Array.from({ length: 21 }, (_, i: number) => ({ row: row(`r${i}`) })) } }])], { limit: 'menus' }],
    ['an id twice', [file([{ row: row('a') }, { row: row('a') }])], { policy: 'menus_id' }],
    ['a menu twice', [file(), file()], { policy: 'menus_id' }],
    ['an id of other letters', [file([{ row: row('A b') }])], { policy: 'menus_id' }],
    ["the desktop's own name", [file(undefined, { label: 'window' })], { policy: 'menus_reserved_name' }],
    ["the app's own name", [file(undefined, { label: 'Notepad' })], { policy: 'menus_reserved_name' }],
    ['a label over two lines', [file([{ row: row('a', { label: 'a\nb' }) }])], { policy: 'menus_label' }],
    ['a label that turns the writing round', [file([{ row: row('a', { label: 'a\u202eb' }) }])], { policy: 'menus_label' }],
    ['a label that is too long', [file([{ row: row('a', { label: 'x'.repeat(41) }) }])], { policy: 'menus_label' }],
    ['a note that is too long', [file([{ row: row('a', { note: 'x'.repeat(25) }) }])], { policy: 'menus_note' }],
    ['a menu with nothing in it', [file([])], { policy: 'menus_empty' }],
    ["a key the browser keeps", [file([{ row: row('a', { keys: 'Mod+W' }) }])], { policy: 'menus_keys' }],
    ['a key somebody types with', [file([{ row: row('a', { keys: 'S' }) }])], { policy: 'menus_keys' }],
  ])('are refused whole for %s', (_why: string, menus: Menu[], why: unknown) => expect(refused(read(menus))).toEqual(why));

  it('are refused over their size in all', () => {
    const big: Menu[] = Array.from({ length: 12 }, (_, m: number): Menu => file(Array.from({ length: 40 }, (_, i: number) => ({ row: row(`r${i}`, { label: 'x'.repeat(40) }) })), { id: `m${m}`, label: `M${m}` }));
    expect(refused(read(big))).toEqual({ limit: 'menus' });
  });

  it('keep markup as the characters it is', () => {
    const r: MenusRead = read([file([{ row: row('a', { label: '<b>hi</b>' }) }])]);
    expect(r.ok && (r.is.menus[0].rows[0] as BarItem).label).toBe('<b>hi</b>');
  });
});

describe('a key', () => {
  const press = (key: string, code: string, more: Partial<KeyPressed> = {}): KeyPressed => ({ key, code, mod: false, alt: false, shift: false, other: false, ...more });
  it('is written one way', () => {
    expect(keysOf('Shift+Mod+S')).toEqual(['Mod', 'Shift', 'S']);
    expect(keysOf('F2')).toEqual(['F2']);
    for (const bad of ['Mod+Mod+S', 'Mod+', 'Ctrl+S', 'Mod+Escape', 'F10', 'F11', 'Shift+S', 'Alt+M']) expect(keysOf(bad)).toBeNull();
  });
  it('does what its row does', () => {
    const r: MenusRead = read([file([{ row: row('save', { keys: 'Mod+S' }) }, { more: { id: 'in', label: 'In', rows: [{ row: row('as', { keys: 'Mod+Shift+S' }) }] } }])]);
    if (!r.ok) throw new Error('refused');
    const id = (p: KeyPressed): string | undefined => rowPressed(r.is.menus, p)?.id;
    expect(id(press('s', 'KeyS', { mod: true }))).toBe('app-file-save');
    expect(id(press('S', 'KeyS', { mod: true, shift: true }))).toBe('app-file-as');
    expect(id(press('s', 'KeyS'))).toBeUndefined();
    expect(id(press('s', 'KeyS', { mod: true, other: true }))).toBeUndefined();
  });
});
