/**
 * Saving a file too large to gather in the page: its chunks go to a target as they are read, so
 * the page never holds more than one.
 *
 * Pure over its I/O (SBIO): the reader and the target are handed in (browser-save-target.ts).
 */
import { agentFileChunks, PulledFileError, type ChunkReader } from '@/components/file-manager/pulled-file-reader';
import { formatBytes } from '@/lib/format-bytes';

export interface SaveTarget {
  readonly write: (data: Uint8Array) => Promise<void>;
  /** The file is whole: the person has it once this resolves. */
  readonly finish: () => Promise<void>;
  /** The file will not be whole: nothing of it is left. */
  readonly discard: () => Promise<void>;
}

export interface LargeFileIO {
  /** The most this browser can save this way, or null where it writes to disk as it reads. */
  readonly limit: bigint | null;
  /** Where to put it, or null when the person decided against it. */
  readonly open: (name: string) => Promise<SaveTarget | null>;
}

export type LargeSave = 'saved' | 'cancelled';

export function overTheLimit(limit: bigint): string {
  return `this browser can save files of up to ${formatBytes(Number(limit))}. Open Citadel in Chrome or Edge on this computer, or start the Citadel Agent, to save it`;
}

export async function saveLargeFile(name: string, size: bigint, readChunk: ChunkReader, io: LargeFileIO): Promise<LargeSave> {
  if (io.limit !== null && size > io.limit) throw new PulledFileError(name, overTheLimit(io.limit));
  const target: SaveTarget | null = await io.open(name);
  if (target === null) return 'cancelled';
  try {
    for await (const chunk of agentFileChunks(name, readChunk)) {
      if (io.limit !== null && chunk.totalSize > io.limit) throw new PulledFileError(name, overTheLimit(io.limit));
      await target.write(chunk.data);
    }
  } catch (error: unknown) {
    await target.discard();
    throw error;
  }
  await target.finish();
  return 'saved';
}
