/**
 * A file an app holds open is written over the version it was read as and no other, and is the same
 * file through a rename. Driven through the real RevfsService; only its I/O boundary is stood in
 * for, by a server and a disk that keep what they are given.
 */
import { describe, expect, it } from 'vitest';
import type { RevfsIntent, RevfsIntentResult } from '@/types/revfs-intents';
import type { RevfsFileMetadata, RevfsNode } from '@/types/revfs-types';
import type { FileAt } from '@/lib/citadel-apps/runtime/mounted-file';
import { findNode } from '../tree-operations';
import type { RevfsService } from '../revfs-service';
import { ServerFiles, type ServerFile } from '../server-file-source';
import { ALICE, createTestService, defaultIntentHandler } from './revfs-service-test-helpers';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const text = (at: FileAt): string => new TextDecoder().decode(at.bytes);
const meta = (fileId: string, size: number): RevfsFileMetadata => ({ fileId, fileName: 'a.txt', fileSize: size, fileType: '', virtualDirectory: '', uploadedByCid: ALICE });

interface World { readonly stored: Map<string, Uint8Array>; disk: RevfsNode | null; refuse: string | null }

function windowOn(world: World): RevfsService {
  return createTestService(defaultIntentHandler({
    'persist-tree': (i: RevfsIntent): RevfsIntentResult => { if (i.type === 'persist-tree') world.disk = structuredClone(i.tree); return { type: 'persist-tree', success: true }; },
    'load-tree': (): RevfsIntentResult => ({ type: 'load-tree', tree: structuredClone(world.disk) }),
    'backend-send-file': (i: RevfsIntent): RevfsIntentResult => {
      if (world.refuse !== null) return { type: 'backend-send-file', success: false, reason: world.refuse };
      if (i.type === 'backend-send-file') world.stored.set(i.virtualDir, i.content);
      return { type: 'backend-send-file', success: true };
    },
    'backend-download-file': (): RevfsIntentResult => ({ type: 'backend-download-file', success: true, downloadPath: '' }),
    'backend-read-pulled-chunk': (i: RevfsIntent): RevfsIntentResult => {
      const data: Uint8Array = (i.type === 'backend-read-pulled-chunk' ? world.stored.get(i.virtualDir) : undefined) ?? new Uint8Array(0);
      return { type: 'backend-read-pulled-chunk', answer: { kind: 'chunk', chunk: { offset: 0n, totalSize: BigInt(data.length), data } } } as RevfsIntentResult;
    },
  }));
}
const world = (): World => ({ stored: new Map(), disk: null, refuse: null });

async function opened(w: World): Promise<{ service: RevfsService; file: ServerFile }> {
  const service: RevfsService = windowOn(w);
  await service.uploadFileToServer(ALICE, '/', 'a.txt', meta('v1', 3), bytes('one'));
  return { service, file: await new ServerFiles(service).at(ALICE, '/a.txt') };
}

describe('a file held open', () => {
  it('is saved over the version it was read as, under the same key', async () => {
    const w: World = world();
    const { file } = await opened(w);
    const at: FileAt = await file.read();
    expect(text(at)).toBe('one');
    const saved: { kind: string; rev: string } = await file.save(at.rev, bytes('two'));
    expect(saved.kind).toBe('saved');
    expect(await file.read()).toMatchObject({ rev: saved.rev });
    expect([...w.stored.keys()]).toEqual(['/a.txt']);
    expect(text(await file.read())).toBe('two');
  });

  it('is left alone when another window saved it first, and what is there is handed back', async () => {
    const w: World = world();
    const { file } = await opened(w);
    const other: ServerFile = await new ServerFiles(windowOn(w)).at(ALICE, '/a.txt');
    const [mine, theirs]: FileAt[] = [await file.read(), await other.read()];
    await other.save(theirs.rev, bytes('theirs'));
    const answer: Awaited<ReturnType<ServerFile['save']>> = await file.save(mine.rev, bytes('mine'));
    expect(answer.kind).toBe('changed');
    expect(answer.kind === 'changed' && text(answer)).toBe('theirs');
    expect(new TextDecoder().decode(w.stored.get('/a.txt'))).toBe('theirs');
  });

  it('keeps its bytes together through a rename made while it is open', async () => {
    const w: World = world();
    const { service, file } = await opened(w);
    const at: FileAt = await file.read();
    const moves: string[] = [];
    file.onMoved((from: string, to: string): void => { moves.push(`${from} ${to}`); });
    await service.serverRename(ALICE, '/a.txt', 'b.txt');
    expect([moves, file.name()]).toEqual([['/a.txt /b.txt'], 'b.txt']);
    await file.save(at.rev, bytes('two'));
    expect([...w.stored.keys()]).toEqual(['/a.txt']);
    expect(text(await file.read())).toBe('two');
  });

  it('does not write into the copy it shares its bytes with', async () => {
    const w: World = world();
    const { service, file } = await opened(w);
    await service.serverMkdir(ALICE, '/d');
    await service.serverCopy(ALICE, '/a.txt', '/d');
    await file.save((await file.read()).rev, bytes('two'));
    const copy: RevfsNode | null = findNode(await service.getServerTree(ALICE), '/d/a.txt');
    expect(new TextDecoder().decode(w.stored.get(copy?.fileMetadata?.virtualDirectory ?? ''))).toBe('one');
    expect(text(await file.read())).toBe('two');
  });

  it('says why when the server refuses, and is unchanged', async () => {
    const w: World = world();
    const { file } = await opened(w);
    const at: FileAt = await file.read();
    w.refuse = 'Your storage is full.';
    await expect(file.save(at.rev, bytes('two'))).rejects.toThrow('Your storage is full.');
    expect((await file.read()).rev).toBe(at.rev);
  });

  it('is not taken for empty when less of it comes back than it has', async () => {
    const w: World = world();
    const { file } = await opened(w);
    w.stored.clear();
    await expect(file.read()).rejects.toThrow('0 of its 3 bytes');
  });

  it('that was deleted is not made again by a save', async () => {
    const { service, file } = await opened(world());
    const at: FileAt = await file.read();
    await service.removeFileFromServer(ALICE, '/a.txt');
    await expect(file.save(at.rev, bytes('two'))).rejects.toThrow('no longer in your files');
  });
});
