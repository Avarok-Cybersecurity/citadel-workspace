/**
 * Open where the agent is in the page (file-access.ts): there is nothing to open the file with, so
 * its bytes are read over ReadPulledFileChunk and handed to the browser: the share sheet where it
 * takes files (so the person picks the app), a download where it does not or the file is too large
 * for the page's memory. Pure over its I/O (SBIO).
 */
import type { SavedFile } from '@/lib/document-files';
import type { PulledChunk } from '@/types/revfs-intents';
import { MAX_PULLED_FILE_BYTES, readAgentFile, type ChunkReader } from '@/components/file-manager/pulled-file-reader';
import { saveLargeFile, type LargeFileIO, type LargeSave } from './large-file';
import { blobTypeFor } from './blob-type';
import { safeDownloadName } from './download-name';
import type { AgentFileKey } from './agent-file-action';

export interface HandoffIO {
  readonly readChunk: (key: AgentFileKey, offset: bigint, maxLen: number) => Promise<PulledChunk>;
  /** Whether the browser's share sheet takes this file (Web Share API, level 2). */
  readonly canShare: (file: SavedFile) => boolean;
  readonly share: (file: SavedFile) => Promise<void>;
  readonly save: (file: SavedFile) => void;
  readonly large: LargeFileIO;
}

export type Handoff = 'shared' | 'downloaded' | 'cancelled';

const cancelled = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

/** Rejects with the reason when the bytes cannot be read; a dismissed share sheet is not a failure. */
export async function handToBrowser(name: string, size: bigint, key: AgentFileKey, io: HandoffIO): Promise<Handoff> {
  const readChunk: ChunkReader = (offset: bigint, maxLen: number): Promise<PulledChunk> => io.readChunk(key, offset, maxLen);
  if (size > MAX_PULLED_FILE_BYTES) {
    const done: LargeSave = await saveLargeFile(safeDownloadName(name), size, readChunk, io.large);
    return done === 'saved' ? 'downloaded' : 'cancelled';
  }
  const bytes: Uint8Array = await readAgentFile(name, readChunk, MAX_PULLED_FILE_BYTES);
  const file: SavedFile = { bytes, mime: blobTypeFor(bytes, name), name: safeDownloadName(name) };
  if (!io.canShare(file)) {
    io.save(file);
    return 'downloaded';
  }
  try {
    await io.share(file);
    return 'shared';
  } catch (error: unknown) {
    if (cancelled(error)) return 'cancelled';
    throw error;
  }
}
