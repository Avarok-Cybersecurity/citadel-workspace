/**
 * The sidebar's recent files: a file is its target and its path, so opening it again moves its one
 * entry to the top; the list keeps at most RECENT_FILES_KEPT; anything not in the shape this client
 * writes is refused, never shown.
 */
import { describe, expect, it } from 'vitest';
import {
  RECENT_FILES_KEPT, noteOpen, readRecentFiles, withoutFile, type RecentFile, type RecentTarget,
} from '../recent-file';

const SERVER: RecentTarget = { kind: 'server' };
const DANA: RecentTarget = { kind: 'peer', cid: 4n };

const file = (target: RecentTarget, path: string, openedAt: number): RecentFile => ({
  target, path, name: path.slice(path.lastIndexOf('/') + 1), peerName: target.kind === 'peer' ? 'Dana E' : null, app: 'docs', openedAt,
});

describe('noteOpen', () => {
  it('puts the file opened last first', () => {
    const list: RecentFile[] = noteOpen(noteOpen([], file(SERVER, '/a.docx', 1)), file(SERVER, '/b.docx', 2));
    expect(list.map((f) => f.path)).toEqual(['/b.docx', '/a.docx']);
  });

  it('moves a reopened file to the top instead of listing it twice', () => {
    let list: RecentFile[] = [];
    for (const [path, at] of [['/a.docx', 1], ['/b.docx', 2], ['/a.docx', 3]] as const) list = noteOpen(list, file(SERVER, path, at));
    expect(list.map((f) => [f.path, f.openedAt])).toEqual([['/a.docx', 3], ['/b.docx', 2]]);
  });

  it('keeps one path on two targets apart: they are two files', () => {
    const list: RecentFile[] = noteOpen(noteOpen([], file(SERVER, '/a.docx', 1)), file(DANA, '/a.docx', 2));
    expect(list).toHaveLength(2);
  });

  it('drops the least recent past the cap', () => {
    let list: RecentFile[] = [];
    for (let i: number = 0; i < RECENT_FILES_KEPT + 3; i += 1) list = noteOpen(list, file(SERVER, `/f${i}.txt`, i));
    expect(list).toHaveLength(RECENT_FILES_KEPT);
    expect(list[0]?.path).toBe(`/f${RECENT_FILES_KEPT + 2}.txt`);
    expect(list.some((f) => f.path === '/f0.txt')).toBe(false);
  });
});

describe('withoutFile', () => {
  it('removes only the file at that target and path', () => {
    const list: RecentFile[] = [file(DANA, '/a.docx', 2), file(SERVER, '/a.docx', 1)];
    expect(withoutFile(list, { target: SERVER, path: '/a.docx' })).toEqual([file(DANA, '/a.docx', 2)]);
  });
});

describe('readRecentFiles', () => {
  it("reads a peer's file kept without the peer's name", () => {
    const kept: RecentFile = { ...file(DANA, '/a.docx', 2), peerName: null };
    expect(readRecentFiles({ version: 1, files: [kept] })).toEqual([kept]);
  });

  it('reads nothing kept as an empty list', () => {
    expect(readRecentFiles(undefined)).toEqual([]);
  });

  it('reads back what it writes, the peer CID still a bigint', () => {
    const kept: RecentFile[] = [file(DANA, '/a.docx', 2), file(SERVER, '/b.png', 1)];
    expect(readRecentFiles(structuredClone({ version: 1, files: kept }))).toEqual(kept);
  });

  it.each([
    ['another layout', { version: 2, files: [] }],
    ['a peer CID kept as a string', { version: 1, files: [{ ...file(DANA, '/a', 1), target: { kind: 'peer', cid: '4' } }] }],
    ['a relative path', { version: 1, files: [file(SERVER, 'a.docx', 1)] }],
    ['an unknown target', { version: 1, files: [{ ...file(SERVER, '/a', 1), target: { kind: 'group' } }] }],
    ["a peer's name on a file on the server", { version: 1, files: [{ ...file(SERVER, '/a', 1), peerName: 'Dana E' }] }],
  ])('refuses %s', (_why: string, value: unknown) => {
    expect(() => readRecentFiles(value)).toThrow();
  });
});
