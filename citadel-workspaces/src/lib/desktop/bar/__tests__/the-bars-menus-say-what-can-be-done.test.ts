/** The bar's menus, as data: nothing here is offered that the desktop cannot do, and what cannot be done now says why. */
import { describe, expect, it } from 'vitest';
import { groundRows } from '../../desk-actions';
import { openTaskManager, type DeskWindow } from '../../window-types';
import { appMenu, deskMenus, foldedChip, windowMenu, type BarItem, type BarMenu, type BarRow, type DeskAsked } from '../bar-menus';

const NOTE: DeskWindow = { id: 2, app: { kind: 'app', appId: 'a.note', file: '/x.txt' }, rect: { x: 0, y: 0, w: 1, h: 1 }, mode: 'normal', minimised: false };
const WINDOWS: readonly DeskWindow[] = [{ ...NOTE, id: 5, app: { kind: 'files' } }, { ...NOTE, id: 3, app: { kind: 'app', appId: 'a.note' } }, NOTE];
const ASKED: DeskAsked = {
  ground: groundRows({ creatable: [{ appId: 'a.note', appName: 'Notepad', icon: { png_base64: 'AA==', max_bytes: 1n }, name: 'Text file', fileName: 'New.txt', surface: 'desktop_window', widget: false }], storage: { kind: 'ready' }, windows: 1, share: 'off' }),
  looks: [{ id: 'classic', name: 'Classic' }, { id: 'ledge', name: 'Ledge' }], look: 'ledge',
  above: [{ nodeId: 'root', name: 'Halden' }, { nodeId: 'mid', name: 'Plant' }], share: 'off',
};
const items = (rows: readonly BarRow[]): readonly BarItem[] => rows.flatMap((r: BarRow): readonly BarItem[] => (r.kind === 'item' ? [r] : r.kind === 'more' ? items(r.rows) : []));
const labels = (menu: BarMenu | undefined): string[] => (menu === undefined ? [] : items(menu.rows).map((i: BarItem): string => i.label));
const menu = (all: readonly BarMenu[], id: string): BarMenu | undefined => all.find((m: BarMenu): boolean => m.id === id);

describe('the bar of a desktop with no window in front', () => {
  it('has the desktop, New, View and Go', () => {
    const all: readonly BarMenu[] = deskMenus(ASKED);
    expect(all.map((m: BarMenu): string => m.label)).toEqual(['Desktop', 'New', 'View', 'Go']);
    expect(labels(menu(all, 'new'))).toEqual(['Text file', 'New folder']);
    expect(labels(menu(all, 'go')).slice(0, 2)).toEqual(['Up to Plant', 'Up to Halden']);
    expect(items(menu(all, 'view')?.rows ?? []).filter((i: BarItem): boolean => i.mark === 'radio').map((i: BarItem): string => i.label)).toEqual(['Ledge']);
  });
  it('turns being seen on and off, and says a private one is the person\'s alone', () => {
    const share = (to: DeskAsked['share']): BarItem | undefined => items(menu(deskMenus({ ...ASKED, share: to }), 'desktop')?.rows ?? []).find((i: BarItem): boolean => i.id === 'share');
    expect(share('off')).toMatchObject({ mark: 'none', do: { kind: 'share', as: 'read' } });
    expect(share('read')).toMatchObject({ mark: 'tick', do: { kind: 'share', as: 'off' } });
    expect(share(null)?.off).toBe('This desktop is private');
  });
  it('says what is missing while the ground is not there, and never has an empty menu', () => {
    for (const ground of [null, []]) for (const m of deskMenus({ ...ASKED, ground })) expect(m.rows.length).toBeGreaterThan(0);
  });
});

describe('the bar of a window in front', () => {
  it('names the app, leads to its page and to what it takes, and closes every window of it', () => {
    const chip: BarMenu = appMenu(NOTE, 'Notepad', WINDOWS);
    expect(chip.label).toBe('Notepad');
    expect(items(chip.rows).map((i: BarItem) => i.do)).toEqual([{ kind: 'app-page', appId: 'a.note' }, { kind: 'desk', action: openTaskManager }, { kind: 'close-all', ids: [3, 2] }]);
    expect(labels(appMenu(WINDOWS[0], 'Files', WINDOWS))).toEqual(['Task Manager', 'Close its window']);
  });
  it('lists the windows in the order they were opened, with a tick at the front one', () => {
    const rows: readonly BarItem[] = items(windowMenu({ windows: WINDOWS.map((win: DeskWindow) => ({ win, name: `w${win.id}` })), front: NOTE, screen: { on: true } }).rows);
    expect(rows.filter((i: BarItem): boolean => i.id.startsWith('window-')).map((i: BarItem): string => `${i.label}${i.mark === 'tick' ? '*' : ''}`)).toEqual(['w2*', 'w3', 'w5']);
    expect(rows[rows.length - 1].label).toBe('Leave full screen');
  });
  it('says why nothing can be minimised with no window in front, and offers no screen where there is none', () => {
    const rows: readonly BarItem[] = items(windowMenu({ windows: [], front: null, screen: null }).rows);
    expect(rows.filter((i: BarItem): boolean => i.off !== null).map((i: BarItem): string => i.id)).toEqual(['minimise', 'maximise', 'tidy']);
    expect(rows.some((i: BarItem): boolean => i.id === 'screen')).toBe(false);
  });
  it('keeps every row when the menus are folded into the chip', () => {
    const chip: BarMenu = appMenu(NOTE, 'Notepad', WINDOWS);
    const all: readonly BarMenu[] = deskMenus(ASKED);
    const folded: BarMenu = foldedChip(chip, all, [windowMenu({ windows: [], front: NOTE, screen: null })]);
    const ids: string[] = items(folded.rows).map((i: BarItem): string => i.id);
    for (const m of [chip, ...all]) for (const i of items(m.rows)) expect(ids).toContain(i.id);
  });
});
