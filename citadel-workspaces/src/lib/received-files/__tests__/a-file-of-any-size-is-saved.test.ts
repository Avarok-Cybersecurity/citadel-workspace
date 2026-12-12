/**
 * A received file larger than the page's memory reaches the person: its chunks go where the
 * person chose as they are read, or are gathered up to a limit that is said. A file is also never
 * another one that took its name.
 *
 * The agent is a double that makes a file's bytes as they are asked for, so a size no test could
 * hold is read here; the browser's dialog and its writable file are doubles as jsdom has neither.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openReceivedFile, type ReceivedFileAsk, type ReceivedFileIO } from '../received-file';
import { browserLargeFileIO } from '../browser-save-target';
import { saveLargeFile, type LargeFileIO, type SaveTarget } from '../large-file';
import { fileAccess } from '../file-access';
import type { FileTransfer } from '@/lib/file-transfer/types';
import type { PulledChunk } from '@/types/revfs-intents';
import type { SavedFile } from '@/lib/document-files';

const MB: bigint = 1024n * 1024n;

function agentFile(size: bigint, breaksAt: bigint | null = null): (offset: bigint, maxLen: number) => Promise<PulledChunk> {
  return async (offset: bigint, maxLen: number): Promise<PulledChunk> => {
    if (breaksAt !== null && offset >= breaksAt) throw new Error('the agent stopped');
    const left: bigint = size - offset;
    return { totalSize: size, offset, data: new Uint8Array(Number(left < BigInt(maxLen) ? left : BigInt(maxLen))).fill(Number(offset / MB) % 251) };
  };
}

interface Recorded { target: SaveTarget; written: () => bigint; largest: () => number; ended: string[] }
function recording(): Recorded {
  let total: bigint = 0n;
  let largest: number = 0;
  const ended: string[] = [];
  return {
    target: {
      write: async (data: Uint8Array): Promise<void> => { total += BigInt(data.length); largest = Math.max(largest, data.length); },
      finish: async (): Promise<void> => { ended.push('finished'); },
      discard: async (): Promise<void> => { ended.push('discarded'); },
    },
    written: (): bigint => total, largest: (): number => largest, ended,
  };
}

const received = (fileSize: bigint, objectId?: string): FileTransfer => ({
  id: 't1', fileName: 'film.mov', fileSize: Number(fileSize), fileType: '', state: 'complete', progress: 100, sender_cid: '9', recipient_cid: '7',
  downloadPath: '/transfers/9/film.mov', createdAt: 0, updatedAt: 0, isIncoming: true, ...(objectId === undefined ? {} : { objectId }),
});

function io(size: bigint, large: LargeFileIO): { io: ReceivedFileIO; saved: SavedFile[]; asks: ReceivedFileAsk[] } {
  const saved: SavedFile[] = [];
  const asks: ReceivedFileAsk[] = [];
  const read: (offset: bigint, maxLen: number) => Promise<PulledChunk> = agentFile(size);
  return { saved, asks, io: {
    readChunk: (ask: ReceivedFileAsk, offset: bigint, maxLen: number): Promise<PulledChunk> => { asks.push(ask); return read(offset, maxLen); },
    save: (file: SavedFile): void => { saved.push(file); }, large,
  } };
}

describe('saving a received file', () => {
  it('writes a large one as it is read, never holding more than a chunk', async () => {
    const size: bigint = 600n * MB + 5n;
    const r: Recorded = recording();
    const page: ReturnType<typeof io> = io(size, { limit: null, open: async (): Promise<SaveTarget> => r.target });
    expect(await openReceivedFile(received(size, '11'), page.io)).toEqual({ kind: 'saved' });
    expect([r.written(), r.largest(), r.ended]).toEqual([size, Number(MB), ['finished']]);
    expect(page.saved).toEqual([]);
  });

  it('downloads a small one in one click, and names the transfer that brought it', async () => {
    const page: ReturnType<typeof io> = io(5n, { limit: null, open: async (): Promise<null> => { throw new Error('nobody is asked where to put a small file'); } });
    expect(await openReceivedFile(received(5n, '340282366920938463463374607431768211455'), page.io)).toEqual({ kind: 'saved' });
    expect(page.saved.map((f: SavedFile): number => f.bytes.length)).toEqual([5]);
    expect(page.asks[0].transfer).toBe(340282366920938463463374607431768211455n);
  });

  it('takes a dismissed save dialog as a choice', async () => {
    const page: ReturnType<typeof io> = io(600n * MB, { limit: null, open: async (): Promise<null> => null });
    expect(await openReceivedFile(received(600n * MB), page.io)).toEqual({ kind: 'cancelled' });
    expect(page.asks).toEqual([]);
  });

  it('leaves nothing half written when the read stops', async () => {
    const r: Recorded = recording();
    await expect(saveLargeFile('film.mov', 600n * MB, agentFile(600n * MB, 10n * MB), { limit: null, open: async (): Promise<SaveTarget> => r.target })).rejects.toThrow('the agent stopped');
    expect(r.ended).toEqual(['discarded']);
  });

  it('says what to do about a file this browser cannot save, before reading any of it', async () => {
    const page: ReturnType<typeof io> = io(2048n * MB, browserLargeFileIO({}));
    const opened: Awaited<ReturnType<typeof openReceivedFile>> = await openReceivedFile(received(2048n * MB), page.io);
    expect(opened.kind === 'unreadable' && opened.reason).toMatch(/up to 1(\.0)? GB.*Citadel Agent/);
    expect(page.asks).toEqual([]);
  });

  it('refuses another file that took its name, where the entry kept no transfer id', async () => {
    const page: ReturnType<typeof io> = io(6n, { limit: null, open: async (): Promise<null> => null });
    const opened: Awaited<ReturnType<typeof openReceivedFile>> = await openReceivedFile(received(5n), page.io);
    expect(opened.kind === 'unreadable' && opened.reason).toMatch(/another file has taken its name/);
  });
});

describe("the browser's save target", () => {
  afterEach((): void => { vi.restoreAllMocks(); });

  it('writes to the file the person chose, and a dismissed dialog chooses none', async () => {
    const calls: string[] = [];
    const file: unknown = { createWritable: async (): Promise<object> => ({ write: async (d: Uint8Array): Promise<void> => { calls.push(`write ${d.length}`); }, close: async (): Promise<void> => { calls.push('close'); }, abort: async (): Promise<void> => { calls.push('abort'); } }) };
    const chosen: LargeFileIO = browserLargeFileIO({ showSaveFilePicker: async ({ suggestedName }) => { calls.push(suggestedName); return file as FileSystemFileHandle; } });
    const target: SaveTarget | null = await chosen.open('film.mov');
    await target?.write(new Uint8Array(3));
    await target?.finish();
    expect([chosen.limit, calls]).toEqual([null, ['film.mov', 'write 3', 'close']]);
    const dismissed: LargeFileIO = browserLargeFileIO({ showSaveFilePicker: async () => { throw Object.assign(new Error('no'), { name: 'AbortError' }); } });
    expect(await dismissed.open('film.mov')).toBeNull();
  });

  it('gathers the chunks into one download where there is no such dialog', async () => {
    const blobs: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob): string => { blobs.push(blob); return 'blob:t'; }, revokeObjectURL: (): void => undefined }));
    const named: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement): void { named.push(this.download); });
    const target: SaveTarget | null = await browserLargeFileIO({}).open('film.mov');
    await target?.write(new Uint8Array([1, 2]));
    await target?.write(new Uint8Array([3]));
    expect(blobs).toEqual([]);
    await target?.finish();
    expect([blobs.map((b: Blob): number => b.size), named]).toEqual([[3], ['film.mov']]);
  });
});

describe('what the page offers for a file', () => {
  it('is the computer\'s apps with the installed agent, and a copy with the one in the page', () => {
    expect([fileAccess('loopback'), fileAccess('undecided'), fileAccess('worker')]).toEqual(['computer', 'computer', 'browser']);
  });
});
