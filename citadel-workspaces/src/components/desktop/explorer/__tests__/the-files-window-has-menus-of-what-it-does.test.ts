/** Files' menus: every row does something or says why not, and none is there twice. */
import { describe, expect, it, vi } from 'vitest';
import { doneBy, type OwnItem, type OwnMenu, type OwnRow } from '@/lib/desktop/bar/own-menus';
import { MY_FILES } from '@/lib/explorer/place';
import { explorerMenus, type ExplorerNow } from '../explorer-menus';

const nav: ExplorerNow['nav'] = { place: MY_FILES, back: null, forward: vi.fn(), go: vi.fn() } as unknown as ExplorerNow['nav'];
const tools: NonNullable<ExplorerNow['folder']> = { upload: { kind: 'offered' }, onUpload: vi.fn(), onNewFolder: vi.fn(), onSend: null, refreshLabel: 'Refresh', onRefresh: vi.fn() } as unknown as NonNullable<ExplorerNow['folder']>;
const now = (over: Partial<ExplorerNow> = {}): ExplorerNow => ({
  nav, up: null, folder: tools, reading: false, view: 'list', onView: vi.fn(), order: { by: 'name', down: false }, dateName: 'Modified', onOrder: vi.fn(), grouped: false, onGrouped: vi.fn(),
  sections: [{ heading: null, rows: [{ name: 'Recents', place: { kind: 'recents' }, icon: 'recents' }, { name: 'My files', place: MY_FILES, icon: 'mine' }] }], onPath: vi.fn(), onFind: vi.fn(), ...over,
});
const rows = (items: readonly OwnItem[]): OwnRow[] => items.flatMap((r: OwnItem): OwnRow[] => (r.kind === 'row' ? [r] : r.kind === 'more' ? rows(r.rows) : []));
const all = (menus: readonly OwnMenu[]): OwnRow[] => menus.flatMap((m: OwnMenu): OwnRow[] => rows(m.rows));
const off = (x: ExplorerNow): string[] => all(explorerMenus(x)).filter((r: OwnRow): boolean => r.off !== null).map((r: OwnRow): string => r.id);

describe('the menus of Files', () => {
  it('do what the window’s own tools do', () => {
    const x: ExplorerNow = now();
    for (const [menu, id] of [['file', 'new-folder'], ['file', 'upload'], ['view', 'as-grid'], ['view', 'sort-date'], ['view', 'group'], ['view', 'find'], ['view', 'refresh'], ['go', 'forward'], ['go', 'path'], ['go', 'to-recents']]) doneBy(explorerMenus(x), menu, id)?.();
    for (const ran of [tools.onNewFolder, tools.onUpload, x.onGrouped, x.onFind, tools.onRefresh, nav.forward, x.onPath]) expect(ran).toHaveBeenCalledOnce();
    expect(x.onView).toHaveBeenCalledWith('grid');
    expect(x.onOrder).toHaveBeenCalledWith('date');
    expect(nav.go).toHaveBeenCalledWith({ kind: 'recents' });
  });
  it('say which view, order and place it is in', () => {
    const marked: string[] = all(explorerMenus(now())).filter((r: OwnRow): boolean => r.mark !== 'none').map((r: OwnRow): string => r.label);
    expect(marked).toEqual(['As a list', 'Name', 'My files']);
  });
  it('have no row that would do nothing', () => {
    expect(all(explorerMenus(now({ view: null }))).some((r: OwnRow): boolean => r.id.startsWith('as-'))).toBe(false);
    expect(off(now())).toEqual(['send', 'back', 'up']);
    expect(off(now({ folder: null, reading: true }))).toEqual(['new-folder', 'upload', 'send', 'as-list', 'as-grid', 'sort-name', 'sort-date', 'sort-size', 'sort-kind', 'group', 'find', 'refresh', 'back', 'up']);
  });
});
