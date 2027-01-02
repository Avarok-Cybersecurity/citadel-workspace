/**
 * What can be done with an icon, a file, the ground and a window: one list each, which every menu
 * shows and every key looks in. Real manifests and real windows; nothing is stood in for.
 */
import { describe, expect, it } from 'vitest';
import type { CreatableFile } from '../create-file';
import { groundRows, iconRows, keyRow, PLACES, windowRows, type DeskThing, type GroundDo, type IconsAsked, type MenuRow } from '../desk-actions';
import type { ShareMode } from '../strip';
import { openAbout, openTaskManager, type DeskWindow } from '../window-types';

const NOTE: CreatableFile = { appId: 'com.acme.pad', appName: 'Pad', icon: { png_base64: 'AA==', max_bytes: 1n }, name: 'Note', fileName: 'Untitled note.note', surface: 'desktop_window', widget: false };
const APP: DeskThing = { key: 'app:com.acme.pad', kind: 'entry', name: 'Pad' };
const FILE: DeskThing = { key: 'file:a.txt', kind: 'file', name: 'a.txt' };
const FOLDER: DeskThing = { key: 'file:Plans', kind: 'folder', name: 'Plans' };
const labels = <D,>(rows: readonly MenuRow<D>[]): string[] => rows.flatMap((r: MenuRow<D>): string[] => (r.kind === 'line' ? [] : [r.label]));
const refused = <D,>(rows: readonly MenuRow<D>[]): Record<string, string> => Object.fromEntries(rows.flatMap((r: MenuRow<D>): [string, string][] => (r.kind !== 'line' && r.off !== null ? [[r.label, r.off]] : [])));

describe('what can be done', () => {
  it('with an app: open it, and make it a tab only for who may', () => {
    expect(labels(iconRows({ things: [APP], tab: null, storage: { kind: 'ready' }, card: null }))).toEqual(['Open']);
    expect(labels(iconRows({ things: [APP], tab: 'com.acme.pad', storage: { kind: 'ready' }, card: null }))).toEqual(['Open', 'Add as a tab for everyone']);
  });

  it('with a file or a folder: rename, duplicate and delete it too', () => {
    for (const thing of [FILE, FOLDER]) expect(labels(iconRows({ things: [thing], tab: null, storage: { kind: 'ready' }, card: null }))).toEqual(['Open', 'Rename', 'Duplicate', 'Delete…']);
  });

  it('with a file an app shows as a card: stand it on the desktop, and take it back', () => {
    const rows = (card: IconsAsked['card']): readonly MenuRow<GroundDo>[] => iconRows({ things: [FILE], tab: null, storage: { kind: 'ready' }, card });
    expect(labels(rows({ on: false, appId: 'com.acme.pad', off: null })).slice(0, 2)).toEqual(['Open', 'Show as a widget']);
    expect(labels(rows({ on: true })).slice(0, 2)).toEqual(['Open', 'Show as an icon']);
    expect(refused(rows({ on: false, appId: 'com.acme.pad', off: 'This desktop has 8 widgets already' }))).toEqual({ 'Show as a widget': 'This desktop has 8 widgets already' });
  });

  it('with several: no renaming, and a reason where one of them is an app', () => {
    expect(labels(iconRows({ things: [FILE, FOLDER], tab: null, storage: { kind: 'ready' }, card: null }))).toEqual(['Open 2 items', 'Duplicate', 'Delete 2 items…']);
    expect(refused(iconRows({ things: [FILE, APP], tab: null, storage: { kind: 'ready' }, card: null }))).toEqual({ Duplicate: 'Only files and folders', 'Delete 2 items…': 'Only files and folders' });
  });

  it('with the ground: files can be made only by an app that is here, and only where they can be kept', () => {
    expect(labels(groundRows({ creatable: [], storage: { kind: 'ready' }, windows: 0, share: null }))).not.toContain('Create File');
    const rows: readonly MenuRow<GroundDo>[] = groundRows({ creatable: [NOTE], storage: { kind: 'ready' }, windows: 2, share: null });
    const create: MenuRow<GroundDo> | undefined = rows.find((r: MenuRow<GroundDo>): boolean => r.kind === 'more');
    if (create?.kind !== 'more') throw new Error('nothing can be created');
    expect(create.rows.map((r) => [r.label, r.hint, r.do])).toEqual([['Note', 'Pad', { kind: 'create', file: NOTE }]]);
    expect(refused(rows)).toEqual({});
    expect(refused(groundRows({ creatable: [NOTE], storage: { kind: 'off', why: 'Server storage is turned off on this server.' }, windows: 0, share: null }))).toEqual({
      'Create File': 'Server storage is turned off on this server.', 'New folder': 'Server storage is turned off on this server.', 'Tidy the windows': 'No window is open',
    });
  });

  it('with the ground of a place: be seen or not, each said as what it does now; a private one has nobody to be seen by', () => {
    const rows = (share: ShareMode | null): (GroundDo | null)[] => groundRows({ creatable: [], storage: { kind: 'ready' }, windows: 0, share }).flatMap((r) => (r.kind === 'item' && r.id === 'share' ? [r.do] : []));
    expect(rows('off')).toEqual([{ kind: 'share', as: 'read' }]);
    expect(rows('read')).toEqual([{ kind: 'share', as: 'off' }]);
    expect(rows(null)).toEqual([]);
  });

  it('with a key is what the menu says that key does, and nothing where it is refused', () => {
    const rows: readonly MenuRow<GroundDo>[] = iconRows({ things: [FILE], tab: null, storage: { kind: 'ready' }, card: null });
    expect(keyRow(rows, 'F2')?.do).toEqual({ kind: 'rename', key: FILE.key });
    expect(keyRow(rows, 'Mod+D')?.do).toEqual({ kind: 'duplicate', keys: [FILE.key] });
    expect(keyRow(iconRows({ things: [APP, FILE], tab: null, storage: { kind: 'ready' }, card: null }), 'Delete')).toBeNull();
    expect(keyRow(iconRows({ things: [APP], tab: null, storage: { kind: 'ready' }, card: null }), 'Delete')).toBeNull();
  });

  it('with a window says what it would do now', () => {
    const win: DeskWindow = { id: 3, app: { kind: 'files' }, rect: { x: 0, y: 0, w: 900, h: 500 }, mode: 'maximised', minimised: false, task: 1 };
    expect(labels(windowRows(win, null))).toEqual(['Move with the arrow keys', 'Size with the arrow keys', 'Fill the left half', 'Fill the right half', 'Restore', 'Minimise', 'Task Manager', 'Close']);
    expect(labels(windowRows({ ...win, app: { kind: 'task-manager' } }, null))).not.toContain('Task Manager');
    expect(labels(windowRows(win, [{ id: 1, name: 'Review' }, { id: 2, name: 'Plan' }]))).toEqual(expect.arrayContaining(['Put in “Plan”', 'Put in a new task', 'Take out of “Review”', 'Rename “Review”…']));
  });

  it('names each place once, for every menu that offers it', () => {
    expect(labels(groundRows({ creatable: [], storage: { kind: 'ready' }, windows: 1, share: null }))).toEqual(expect.arrayContaining([PLACES.style.label, PLACES['all-apps'].label]));
  });

  it('ends the menu of the ground with the Task Manager and About, each of which opens the one window of it', (): void => {
    const [tasks, last]: readonly MenuRow<GroundDo>[] = groundRows({ creatable: [], storage: { kind: 'ready' }, windows: 0, share: null }).slice(-2);
    expect(tasks).toMatchObject({ id: 'task-manager', label: 'Task Manager', off: null, do: { kind: 'desk', action: openTaskManager } });
    expect(last).toMatchObject({ kind: 'item', id: 'about', label: 'About', off: null, do: { kind: 'desk', action: openAbout } });
  });
});
