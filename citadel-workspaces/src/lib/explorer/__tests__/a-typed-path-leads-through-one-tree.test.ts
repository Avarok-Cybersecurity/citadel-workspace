/** The typed path: what formats to what, what parses to what, and what is said when it leads nowhere. */
import { describe, expect, it } from 'vitest';
import type { MapNode } from '@/lib/desktop/desk-map';
import { fileManagerLink } from '@/lib/file-manager-location';
import type { RevfsNode } from '@/types/revfs-types';
import { MY_FILES, folderPlace, type ExplorerPlace, type OpenStorage } from '../place';
import { foldersIn, rootsOf, trailOf, type PlaceFolder, type PlaceSources } from '../place-tree';
import { COMPLETIONS, completionsOf, formatPath, namesTyped, resolveTyped, unreadBehind, type Completion } from '../typed-path';

const dir = (path: string, children: RevfsNode[]): RevfsNode => ({ name: path === '/' ? '/' : path.slice(path.lastIndexOf('/') + 1), type: 'directory', path, children, createdAt: 1, updatedAt: 1 });
const file = (path: string): RevfsNode => ({ name: path.slice(path.lastIndexOf('/') + 1), type: 'file', path, createdAt: 1, updatedAt: 1 });
const MINE: RevfsNode = dir('/', [dir('/Plans', [dir('/Plans/Q1', []), file('/Plans/budget.xlsx')]), dir('/Received Files', [])]);
const ADA: RevfsNode = dir('/', [dir('/Bridge', [])]);

const SPACES: Record<string, MapNode> = {
  w: { id: 'w', name: 'Halden Works', kind: 'Workspace', parent: null, children: ['ops', 'hidden'] },
  ops: { id: 'ops', name: 'Operations', kind: 'Office', parent: 'w', children: ['desk', 'desk2'] },
  desk: { id: 'desk', name: 'Incident desk', kind: 'Room', parent: 'ops', children: [] },
  desk2: { id: 'desk2', name: 'Night/Day shift', kind: 'Room', parent: 'ops', children: [] },
};
const sources = (over: Partial<PlaceSources>): PlaceSources => ({
  me: 7n, people: [{ cid: 2n, name: 'Ada' }, { cid: 3n, name: 'Ada' }], workspace: 'w', space: (id: string): MapNode | null => SPACES[id] ?? null,
  tree: (s: OpenStorage): RevfsNode | null => (s.kind === 'server' ? MINE : s.cid === 2n ? ADA : null), ...over,
});
const SRC: PlaceSources = sources({});
const space = (id: string): ExplorerPlace => ({ kind: 'space', id });
const place = (p: ExplorerPlace): unknown => ({ kind: 'place', place: p });

describe('the place tree', () => {
  it('has the own files, the shared folders and the workspace at its top, and nothing the page was not given', () => {
    expect(rootsOf(SRC).map((f: PlaceFolder): string => f.name)).toEqual(['My files', 'Shared', 'Halden Works']);
    expect(rootsOf(sources({ workspace: null })).map((f: PlaceFolder): string => f.name)).toEqual(['My files', 'Shared']);
    expect(foldersIn(space('w'), SRC)?.map((f: PlaceFolder): string => f.name)).toEqual(['Operations']);
  });
  it('tells two people of one name apart', () => {
    expect(foldersIn({ kind: 'people' }, SRC)?.map((f: PlaceFolder): string => f.name)).toEqual(['Ada', 'Ada (2)']);
  });
});

describe('a path', () => {
  const every: readonly ExplorerPlace[] = [MY_FILES, folderPlace({ kind: 'server' }, '/Plans/Q1'), { kind: 'people' }, folderPlace({ kind: 'peer', cid: 2n }, '/Bridge'), space('w'), space('desk'), space('desk2')];
  it('written for a place leads back to it, from anywhere', () => {
    for (const from of every) for (const p of every) expect(resolveTyped(formatPath(trailOf(p, SRC)), from, SRC)).toEqual(place(p));
  });
  it('is written with every name between slashes, and a slash inside a name kept in it', () => {
    expect(formatPath(trailOf(space('desk'), SRC))).toBe('/Halden Works/Operations/Incident desk/');
    expect(formatPath(trailOf(space('desk2'), SRC))).toBe('/Halden Works/Operations/Night\\/Day shift/');
    expect(namesTyped('/a\\/b/c')).toEqual(['a/b', 'c']);
  });
  it('is read whatever its case and with or without its outer slashes', () => {
    expect(resolveTyped('halden works/OPERATIONS', MY_FILES, SRC)).toEqual(place(space('ops')));
  });
  it('without a root is one in the storage that is open', () => {
    expect(resolveTyped('/Bridge', folderPlace({ kind: 'peer', cid: 2n }, '/'), SRC)).toEqual(place(folderPlace({ kind: 'peer', cid: 2n }, '/Bridge')));
    expect(resolveTyped('/Bridge', MY_FILES, SRC)).toEqual({ kind: 'refused', why: 'There is no folder called “Bridge”.' });
  });
  it('that leads nowhere says which name is missing, and where', () => {
    expect(resolveTyped('/My files/Plans/Q9/x', MY_FILES, SRC)).toEqual({ kind: 'refused', why: 'There is no folder called “Q9” in Plans.' });
    expect(resolveTyped('/My files/Plans/budget.xlsx', MY_FILES, SRC)).toEqual({ kind: 'refused', why: '“budget.xlsx” is a file, not a folder.' });
  });
  it('into a space this person may not see reads as one that is not there', () => {
    expect(resolveTyped('/Halden Works/hidden', MY_FILES, SRC)).toEqual({ kind: 'refused', why: 'There is no folder called “hidden” in Halden Works.' });
  });
  it('into a storage that has not been read asks for it', () => {
    expect(resolveTyped('/Shared/Ada (2)/x', MY_FILES, SRC)).toEqual({ kind: 'unread', storage: { kind: 'peer', cid: 3n } });
    expect(unreadBehind('/Shared/Ada (2)/x', MY_FILES, SRC)).toEqual({ kind: 'peer', cid: 3n });
    expect(unreadBehind('/Shared/Ada/B', MY_FILES, SRC)).toBeNull();
  });
});

describe('a file manager link, pasted', () => {
  const link = (cid: bigint, path: string): string => fileManagerLink('https://citadel.example', { storage: { kind: 'peer', cid }, path, item: null, via: null });
  it('leads where the file manager would go', () => {
    expect(resolveTyped(link(2n, '/Bridge'), MY_FILES, SRC)).toEqual(place(folderPlace({ kind: 'peer', cid: 2n }, '/Bridge')));
  });
  it('to somebody who is not a contact, or to a folder that went, is refused', () => {
    expect(resolveTyped(link(99n, '/'), MY_FILES, SRC)).toEqual({ kind: 'refused', why: 'That link leads to files you cannot open here.' });
    expect(resolveTyped(link(2n, '/Gone'), MY_FILES, SRC)).toEqual({ kind: 'refused', why: 'That link leads to “/Gone”, which is not there any more.' });
  });
});

describe('completing', () => {
  const offered = (text: string, from: ExplorerPlace): string[] => completionsOf(text, from, SRC).map((c: Completion): string => c.path);
  it('offers the folders a name could become, as whole paths', () => {
    expect(offered('/', MY_FILES).slice(0, 3)).toEqual(['/My files/', '/Shared/', '/Halden Works/']);
    expect(offered('/halden works/op', MY_FILES)).toEqual(['/Halden Works/Operations/']);
    expect(completionsOf('/My files/pl', MY_FILES, SRC)).toEqual([{ name: 'Plans', path: '/My files/Plans/', typed: 2 }]);
  });
  it('offers no more than fit over the field', () => {
    const many: PlaceSources = sources({ tree: (): RevfsNode => dir('/', Array.from({ length: 40 }, (_: unknown, i: number): RevfsNode => dir(`/Year ${i}`, []))) });
    expect(completionsOf('/My files/y', MY_FILES, many)).toHaveLength(COMPLETIONS);
  });
  it('offers nothing past a name that is not there, and never a file', () => {
    expect(offered('/My files/Nope/a', MY_FILES)).toEqual([]);
    expect(offered('/My files/Plans/b', MY_FILES)).toEqual([]);
  });
});
