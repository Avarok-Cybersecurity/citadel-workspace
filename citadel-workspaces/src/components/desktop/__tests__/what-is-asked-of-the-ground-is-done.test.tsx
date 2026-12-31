/**
 * What a menu's row does once chosen (use-desk-ground.ts), over a folder the test holds: a file is
 * made, waits for its name, then opens; a name that cannot be had leaves the file as it was, place
 * and all; nothing is deleted before the question is answered. The page's own question dialog is
 * used, not a stand-in; the folder is the port the real one is behind.
 */
import { act, fireEvent, renderHook, screen, waitFor, type RenderHookResult } from '@testing-library/react';
import { useReducer, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { CreatableFile } from '@/lib/desktop/create-file';
import type { FolderItem } from '@/lib/desktop/desk-files';
import { deskReducer } from '@/lib/desktop/window-reducer';
import { EMPTY_DESK, type Area, type DeskAction, type DeskState } from '@/lib/desktop/window-types';
import type { DeskFolder } from '../desk-ports';
import type { GroundModel } from '../ground-model';
import { useDeskGround } from '../use-desk-ground';

const AREA: Area = { w: 1000, h: 600 };
const file = (name: string): FolderItem => ({ name, kind: 'file', path: `/Desktop/Desk/${name}` });
interface Shown { readonly hook: RenderHookResult<GroundModel, { items: readonly FolderItem[] }>; readonly log: string[]; readonly state: () => DeskState }

function shown(items: readonly FolderItem[], refuse: string | null = null): Shown {
  const log: string[] = [];
  const say = (what: string): Promise<void> => { log.push(what); return refuse === null ? Promise.resolve() : Promise.reject(new Error(refuse)); };
  const folderOf = (now: readonly FolderItem[]): DeskFolder => ({
    storage: { kind: 'ready' }, exists: true, items: now,
    make: ({ kind, name }: { kind: string; name: string }): Promise<void> => say(`make ${kind} ${name}`),
    rename: (item: FolderItem, to: string): Promise<void> => say(`rename ${item.name} ${to}`),
    duplicate: (item: FolderItem): Promise<void> => say(`duplicate ${item.name}`),
    remove: (item: FolderItem): Promise<void> => say(`remove ${item.name}`),
    read: (): Promise<Uint8Array> => Promise.resolve(new Uint8Array(0)),
  });
  let state: DeskState = EMPTY_DESK;
  const hook: Shown['hook'] = renderHook(({ items: now }: { items: readonly FolderItem[] }): GroundModel => {
    const [desk, dispatch] = useReducer((s: DeskState, a: DeskAction): DeskState => deskReducer(s, a, AREA), EMPTY_DESK);
    state = desk;
    return useDeskGround({ desk, area: AREA, phone: false, dispatch, entries: [], folder: folderOf(now), creatable: [], picture: null, onOpen: (): void => undefined, onFile: (item: FolderItem, appId: string | null): void => { log.push(`open ${item.path} ${appId ?? '-'}`); }, onPlace: (): void => undefined, tabFor: (): null => null });
  }, { initialProps: { items }, wrapper: ({ children }: { children: ReactNode }): JSX.Element => <ConfirmDialogProvider>{children}</ConfirmDialogProvider> });
  return { hook, log, state: (): DeskState => state };
}
const NOTE: CreatableFile = { appId: 'com.acme.pad', appName: 'Pad', name: 'Note', fileName: 'Untitled.note', icon: { png_base64: '', max_bytes: 1n }, surface: 'desktop_window' };

describe('what is asked of the ground', () => {
  it('makes a file under a free name where it was asked for, and opens it once it has its name', async () => {
    const { hook, log, state } = shown([file('Untitled.note')]);
    await act(async (): Promise<void> => { hook.result.current.run({ kind: 'create', file: NOTE }, { c: 4, r: 2 }); await Promise.resolve(); });
    const [made]: string[] = log;
    const name: string = made.replace('make file ', '');
    expect(name).not.toBe('Untitled.note');
    hook.rerender({ items: [file('Untitled.note'), file(name)] });
    expect(hook.result.current.naming).toBe(`file:${name}`);
    expect(hook.result.current.layout.get(`file:${name}`)).toEqual({ c: 4, r: 2 });
    expect(log).toHaveLength(1);
    await act(async (): Promise<void> => { hook.result.current.named('Ideas.note'); await Promise.resolve(); });
    expect(log.slice(1)).toEqual([`rename ${name} Ideas.note`, 'open /Desktop/Desk/Ideas.note com.acme.pad']);
    expect(state().icons.find((i: { key: string }): boolean => i.key === 'file:Ideas.note')?.cell).toEqual({ c: 4, r: 2 });
  });
  it('refuses a name another file has without asking the folder', () => {
    const { hook, log } = shown([file('a.txt'), file('b.txt')]);
    act((): void => hook.result.current.run({ kind: 'rename', key: 'file:a.txt' }, null));
    act((): void => hook.result.current.named('b.txt'));
    expect(log).toEqual([]);
    expect(hook.result.current.naming).toBeNull();
  });
  it('gives an icon its place back when the folder refuses its new name', async () => {
    const { hook, state } = shown([file('a.txt')], 'no');
    act((): void => hook.result.current.place([{ key: 'file:a.txt', cell: { c: 3, r: 1 } }]));
    act((): void => hook.result.current.run({ kind: 'rename', key: 'file:a.txt' }, null));
    await act(async (): Promise<void> => { hook.result.current.named('z.txt'); await Promise.resolve(); await Promise.resolve(); });
    expect(state().icons).toEqual([{ key: 'file:a.txt', cell: { c: 3, r: 1 } }]);
  });
  it('deletes nothing until the question is answered, and nothing on "no"', async () => {
    const { hook, log } = shown([file('a.txt')]);
    act((): void => hook.result.current.run({ kind: 'delete', keys: ['file:a.txt'] }, null));
    expect(log).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await act(async (): Promise<void> => { await Promise.resolve(); });
    expect(log).toEqual([]);
    act((): void => hook.result.current.run({ kind: 'delete', keys: ['file:a.txt'] }, null));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor((): void => { expect(log).toEqual(['remove a.txt']); });
  });
});
