/**
 * The files of a desktop, wired (use-desk-files.ts): which folder they are in, kept once it is
 * there; and where one opens. The folder is the port the person's storage is behind; the apps are
 * read from real manifests by the rules the page uses.
 */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { installOf, listingOf } from '@/test/app-manifests';
import type { InstalledApp } from '@/lib/citadel-apps/openers/installed-openers';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import { homeFor, type FolderItem } from '@/lib/desktop/desk-files';
import type { MapStep } from '@/lib/desktop/desk-map';
import { EMPTY_DESK, type DeskAction } from '@/lib/desktop/window-types';
import type { DeskFolder } from '../desk-ports';
import { PAGE_DESK_PORTS } from '../desk-ports-page';
import type { FilesAsk } from '../FilesWindow';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import type { Desk } from '../use-desk';
import { useDeskFiles, type DeskFiles } from '../use-desk-files';

const PAD: InstalledApp[] = listedApps([listingOf({ id: 'com.acme.pad', name: 'Pad', surfaces: ['desktop_window'], opens: { extensions: ['note'], surface: 'desktop_window', max_bytes: 1024n } })]).map((app: ListedApp): InstalledApp => ({ install: installOf('com.acme.pad', 'Workspace'), app }));
const PATH: readonly MapStep[] = [{ nodeId: 'ops', name: 'Operations' }, { nodeId: 'room', name: 'Incident desk' }];
const item = (name: string, kind: FolderItem['kind'] = 'file'): FolderItem => ({ name, kind, path: `/Desktop/x/${name}` });

interface Asked { readonly files: DeskFiles; readonly homes: string[]; readonly looked: (string | null)[]; readonly did: DeskAction[]; readonly asked: FilesAsk['to'][] }
function shown({ exists, home, loaded = true, installed = PAD, here = { kind: 'unknown' } }: { here?: InstallsHere; exists: boolean; home: string | null; loaded?: boolean; installed?: InstalledApp[] }): Asked {
  const [homes, looked, did, asked]: [string[], (string | null)[], DeskAction[], FilesAsk['to'][]] = [[], [], [], []];
  const none = (): Promise<void> => Promise.resolve();
  const folder: DeskFolder = { at: { account: 7n, path: '/Desktop/x' }, storage: { kind: 'ready' }, exists, items: [], make: none, rename: none, duplicate: none, remove: none, read: (): Promise<Uint8Array> => Promise.resolve(new Uint8Array([1])) };
  const desk: Desk = { memory: { desk: EMPTY_DESK, recents: [], folder: null, home }, loaded, area: null, setArea: (): void => undefined, dispatch: (a: DeskAction): void => { did.push(a); }, setFolder: (): void => undefined, setHome: (to: string): void => { homes.push(to); } };
  const { result } = renderHook((): DeskFiles => useDeskFiles({ ports: { ...PAGE_DESK_PORTS, useFolder: (_account: bigint | null, path: string | null): DeskFolder => { looked.push(path); return folder; } }, account: 7n, here, path: PATH, desk, installed, dispatch: desk.dispatch, askFiles: (to: FilesAsk['to']): void => { asked.push(to); } }));
  return { files: result.current, homes, looked, did, asked };
}

describe('the files of a desktop', () => {
  it('are in the folder this desktop remembers, or the one its space is named for, kept once it is there', () => {
    expect(shown({ exists: true, home: '/Desktop/Old name' }).looked[0]).toBe('/Desktop/Old name');
    const first: Asked = shown({ exists: true, home: null });
    expect([first.looked[0], first.homes]).toEqual([homeFor(PATH), [homeFor(PATH)]]);
    expect(shown({ exists: false, home: null }).homes).toEqual([]);
  });
  it('are looked for nowhere until what was kept is read', () => {
    expect(shown({ exists: true, home: null, loaded: false })).toMatchObject({ looked: [null], homes: [] });
  });
  it('open in an installed app\'s window; a folder, and a file no app opens, in the Files window', async () => {
    const { files, did, asked }: Asked = shown({ exists: true, home: null });
    await act(async (): Promise<void> => { files.open(item('a.note'), null); await new Promise((done: (v: unknown) => void): void => { setTimeout(done, 0); }); });
    expect(did).toEqual([{ kind: 'open', app: { kind: 'app', appId: 'com.acme.pad' }, reuse: true }]);
    files.open(item('Plans', 'folder'), null);
    files.open(item('b.zzz'), null);
    expect(asked.map((to: FilesAsk['to']): string => (to.kind === 'target' ? to.target.path : to.kind))).toEqual(['/Desktop/x/Plans', '/Desktop/x/b.zzz']);
    expect(did).toHaveLength(1);
  });
  it('open in the app that makes such files here, before one that only reads them', () => {
    const notes: InstalledApp[] = listedApps([listingOf({ id: 'com.acme.notes', name: 'Notes', surfaces: ['desktop_window'], opens: { extensions: ['txt', 'md'], surface: 'desktop_window', max_bytes: 1024n }, creates: [{ name: 'Text file', extension: 'txt', file_name: 'Untitled', surface: 'desktop_window' }] })])
      .map((app: ListedApp): InstalledApp => ({ install: { ...installOf('com.acme.notes', 'Workspace'), granted: ['files.opened'] }, app }));
    const { files, did, asked }: Asked = shown({ exists: true, home: null, installed: notes, here: { kind: 'known', installs: notes.map((a: InstalledApp): InstalledApp['install'] => a.install), me: 'maya', nodeId: 'room', ancestors: ['ops'], chosen: new Map() } });
    files.open(item('a.txt'), null);
    expect(did).toEqual([{ kind: 'open', app: { kind: 'app', appId: 'com.acme.notes', file: '/Desktop/x/a.txt' }, reuse: true }]);
    files.open(item('b.md'), null);
    expect(asked).toHaveLength(1);
  });
  it('open on the file itself in an app that was let save it, whatever kept a copy before', () => {
    const lets: InstalledApp[] = PAD.map((a: InstalledApp): InstalledApp => ({ ...a, install: { ...a.install, granted: ['files.opened'] } }));
    const { files, did }: Asked = shown({ exists: true, home: null, installed: lets });
    files.open(item('a.note'), null);
    expect(did).toEqual([{ kind: 'open', app: { kind: 'app', appId: 'com.acme.pad', file: '/Desktop/x/a.note' }, reuse: true }]);
  });
});
