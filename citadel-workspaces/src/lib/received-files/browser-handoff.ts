/**
 * Open on a phone: there is no agent on the device to open the file with, so its bytes are read
 * over ReadPulledFileChunk and handed to the browser: the share sheet where it takes files (so the
 * person picks the app), a download where it does not. Pure over its I/O (SBIO).
 */
import type { SavedFile } from '@/lib/document-files';
import type { PulledChunk } from '@/types/revfs-intents';
import { MAX_PULLED_FILE_BYTES, readAgentFile } from '@/components/file-manager/pulled-file-reader';
import { blobTypeFor } from './blob-type';
import { safeDownloadName } from './download-name';
import type { AgentFileKey } from './agent-file-action';

export interface HandoffIO {
  readonly readChunk: (key: AgentFileKey, offset: bigint, maxLen: number) => Promise<PulledChunk>;
  /** Whether the browser's share sheet takes this file (Web Share API, level 2). */
  readonly canShare: (file: SavedFile) => boolean;
  readonly share: (file: SavedFile) => Promise<void>;
  readonly save: (file: SavedFile) => void;
}

export type Handoff = 'shared' | 'downloaded' | 'cancelled';

const cancelled = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

/** Rejects with the reason when the bytes cannot be read; a dismissed share sheet is not a failure. */
export async function handToBrowser(name: string, key: AgentFileKey, io: HandoffIO): Promise<Handoff> {
  const bytes: Uint8Array = await readAgentFile(name, (offset: bigint, maxLen: number): Promise<PulledChunk> => io.readChunk(key, offset, maxLen), MAX_PULLED_FILE_BYTES);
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
