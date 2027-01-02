/** A window's menus, where a chosen row goes, and the name asked for a new file. */
import { describe, expect, it, vi } from 'vitest';
import type { BarMenu } from '../../bar/bar-menus';
import { closeRow, doneBy, barMenusOf, row, type OwnMenu } from '../../bar/own-menus';
import { AppWindow, AppWindows, type NewFile, type SavedFile, type WindowDoor } from '../app-window';
import { fileNameOf, nameProblem, suggestedName } from '../new-file';
import { windowAt } from '../../suspended/__tests__/suspended-rig';

const door = (): WindowDoor & { closed: number[]; more: number[] } => { const [closed, more]: [number[], number[]] = [[], []]; return { closed, more, another: (p): void => { more.push(p.id); }, suspended: null, close: (p): void => { closed.push(p.id); }, say: (): void => undefined }; };
const wrap: readonly BarMenu[] = [{ id: 'app-view', label: 'View', rows: [{ kind: 'item', id: 'app-view-wrap', label: 'Wrap', keys: [], mark: 'none', note: null, off: null, do: { kind: 'app', menu: 'view', row: 'wrap', role: 'wrap' } }] }];

describe('a row that is chosen', () => {
  it('is the field’s where there is one, and the app’s where there is none', () => {
    const own: AppWindow = new AppWindow(door(), windowAt(1));
    const [chosen, run] = [vi.fn(), vi.fn()];
    own.enter(chosen);
    own.choose({ kind: 'app', menu: 'edit', row: 'undo', role: 'undo' });
    own.hold({ run, wraps: true });
    own.choose({ kind: 'app', menu: 'edit', row: 'undo', role: 'undo' });
    own.choose({ kind: 'app', menu: 'file', row: 'save', role: null });
    expect(chosen.mock.calls).toEqual([['edit', 'undo'], ['file', 'save']]);
    expect(run.mock.calls).toEqual([['undo']]);
  });
  it('closes the window it is in, wherever that is by now', () => {
    const d: ReturnType<typeof door> = door();
    const all: AppWindows = new AppWindows(d, (): number => 5);
    const own: AppWindow = all.of('k', windowAt(1));
    expect(all.of('k', windowAt(4))).toBe(own);
    own.choose({ kind: 'app', menu: 'file', row: 'close', role: 'close' });
    expect(d.closed).toEqual([4]);
  });
  it('opens another window for a new one, with a field or without', () => {
    const d: ReturnType<typeof door> = door();
    const own: AppWindow = new AppWindow(d, windowAt(2));
    const [run] = [vi.fn()];
    own.choose({ kind: 'app', menu: 'file', row: 'new', role: 'new' });
    own.hold({ run, wraps: false });
    own.choose({ kind: 'app', menu: 'file', row: 'new', role: 'new' });
    expect([d.more, run.mock.calls]).toEqual([[2, 2], []]);
  });
  it('is called what the app calls it at once, and a file by its name', () => {
    const own: AppWindow = new AppWindow(door(), { ...windowAt(1), file: null, title: 'Notepad' });
    own.show('Ring the roller people', []);
    expect(own.where().title).toBe('Ring the roller people');
    own.at = { ...own.at, file: 'a.txt', title: 'a.txt' };
    expect(own.where().title).toBe('a.txt');
  });
  it('marks the wrapping as the field has it', () => {
    const own: AppWindow = new AppWindow(door(), windowAt(1));
    own.show(null, wrap);
    const mark = (): unknown => { const r: BarMenu['rows'][number] = own.menus[0].rows[0]; return r.kind === 'item' ? r.mark : null; };
    expect(mark()).toBe('none');
    own.hold({ run: vi.fn(), wraps: true });
    expect(mark()).toBe('tick');
  });
});

describe('a new file', () => {
  const file: NewFile = { name: 'a', extension: 'txt', bytes: new Uint8Array() };
  it('is answered once: with the file, or with no', async () => {
    const own: AppWindow = new AppWindow(door(), windowAt(1));
    const first: Promise<SavedFile | null> = own.ask(file);
    const second: Promise<SavedFile | null> = own.ask(file);
    expect(await first).toBeNull();
    const made: SavedFile = { name: () => 'a.txt' } as unknown as SavedFile;
    own.saved(made);
    expect(await second).toBe(made);
    expect(own.snapshot()).toMatchObject({ asking: null, made });
  });
  it('is not waited for once what asked is gone', async () => {
    const own: AppWindow = new AppWindow(door(), windowAt(1));
    const asked: Promise<SavedFile | null> = own.ask(file);
    own.leave();
    expect([await asked, own.snapshot().asking]).toEqual([null, null]);
  });
  it('has a free name suggested, and one that can be a file’s', () => {
    expect(suggestedName('', 'txt', new Set())).toBe('Untitled');
    expect(suggestedName('Plan', 'txt', new Set(['Plan.txt']))).toBe('Plan 2');
    expect([fileNameOf('a', 'txt'), fileNameOf('a.TXT', 'txt')]).toEqual(['a.txt', 'a.TXT']);
    expect(['', '  ', 'a/b', '..', 'x'.repeat(130)].map((n) => nameProblem(n) === null)).toEqual([false, false, false, false, false]);
    expect(nameProblem('Plan for May')).toBeNull();
  });
});

describe('the desktop’s own windows', () => {
  it('have menus as an app has, each row doing what it says and nothing when it cannot', () => {
    const [go, no] = [vi.fn(), vi.fn()];
    const menus: readonly OwnMenu[] = [{ id: 'file', label: 'File', rows: [row('go', 'Go', go), { kind: 'more', id: 'm', label: 'M', rows: [row('no', 'No', no, { off: 'Not now' })] }, closeRow] }];
    expect(barMenusOf(menus)[0].rows[2]).toMatchObject({ do: { role: 'close' } });
    doneBy(menus, 'file', 'go')?.();
    expect(go).toHaveBeenCalledOnce();
    expect([doneBy(menus, 'file', 'no'), doneBy(menus, 'file', 'gone'), doneBy(menus, 'x', 'go')]).toEqual([null, null, null]);
  });
});
