/**
 * Opening a file someone sent you, the way Slack does: the browser downloads the original, under
 * its original name, as a Blob of what its bytes are.
 *
 * The agent saved the file on its own disk; the page knows only that path (downloadPath). It
 * used to show the path, the only thing it had. The agent now records an accepted chat file as
 * readable by that path (citadel-internal-service kernel/received_reads.rs), so the bytes are
 * read over ReadPulledFileChunk and handed to the browser.
 *
 * Pure over its I/O (SBIO): the chunk read and the save are handed in.
 */
import type { FileTransfer } from '@/lib/file-transfer/types';
import type { SavedFile } from '@/lib/document-files';
import type { PulledChunk } from '@/types/revfs-intents';
import { MAX_PULLED_FILE_BYTES, readAgentFile, type ChunkReader } from '@/components/file-manager/pulled-file-reader';
import { saveLargeFile, type LargeFileIO, type LargeSave } from './large-file';
import { safeDownloadName } from './download-name';
import { blobTypeFor } from './blob-type';

/** Where a received file's bytes are: the session that received it, from whom, at which path. */
export interface ReceivedFileAsk {
  readonly cid: bigint;
  readonly peerCid: bigint;
  readonly savedPath: string;
  /** The transfer that brought it, which tells files of one name apart; null where it was not kept. */
  readonly transfer: bigint | null;
}

export interface ReceivedFileIO {
  readonly readChunk: (ask: ReceivedFileAsk, offset: bigint, maxLen: number) => Promise<PulledChunk>;
  readonly save: (file: SavedFile) => void;
  readonly large: LargeFileIO;
}

type Unreadable = { readonly kind: 'unreadable'; readonly reason: string };
export type ReceivedFileRead = { readonly kind: 'read'; readonly file: SavedFile } | Unreadable;
export type ReceivedFileOpening = { readonly kind: 'saved' | 'cancelled' } | Unreadable;

/** Where a completed incoming transfer's bytes are, or why there is no asking. */
export function receivedFileAsk(transfer: FileTransfer): ReceivedFileAsk | string {
  if (!transfer.isIncoming) return 'This file was sent from this device.';
  if (!transfer.downloadPath) return 'This device has no record of where the agent saved this file.';
  return { cid: BigInt(transfer.recipient_cid), peerCid: BigInt(transfer.sender_cid), savedPath: transfer.downloadPath, transfer: transferIdOf(transfer) };
}

/** The transfer's id as the agent names it, which a record from before it was kept does not have. */
export function transferIdOf(transfer: Pick<FileTransfer, 'objectId'>): bigint | null {
  return transfer.objectId === undefined ? null : BigInt(transfer.objectId);
}

/**
 * The received file's chunks. Where no id says which transfer is meant, the agent may answer with
 * a later file of the same name; its size is what is left to tell them apart by.
 */
function chunksOf(transfer: FileTransfer, ask: ReceivedFileAsk, io: ReceivedFileIO): ChunkReader {
  return async (offset: bigint, maxLen: number): Promise<PulledChunk> => {
    const chunk: PulledChunk = await io.readChunk(ask, offset, maxLen);
    if (ask.transfer === null && chunk.totalSize !== BigInt(transfer.fileSize)) throw new Error('another file has taken its name since it arrived');
    return chunk;
  };
}

const unreadable = (error: unknown): Unreadable => ({ kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) });

/** The received file's bytes, typed and named for the browser, read through `io`. */
export async function readReceivedFile(transfer: FileTransfer, io: ReceivedFileIO, limit: bigint): Promise<ReceivedFileRead> {
  const ask: ReceivedFileAsk | string = receivedFileAsk(transfer);
  if (typeof ask === 'string') return { kind: 'unreadable', reason: ask };
  try {
    const bytes: Uint8Array = await readAgentFile(transfer.fileName, chunksOf(transfer, ask, io), limit);
    return { kind: 'read', file: { bytes, mime: blobTypeFor(bytes, transfer.fileName), name: safeDownloadName(transfer.fileName) } };
  } catch (error: unknown) {
    return unreadable(error);
  }
}

/**
 * Gives the person the received file through the browser, or says why not. One too large for the
 * page's memory is saved as it is read; the person may be asked where, and may decline.
 */
export async function openReceivedFile(transfer: FileTransfer, io: ReceivedFileIO): Promise<ReceivedFileOpening> {
  const ask: ReceivedFileAsk | string = receivedFileAsk(transfer);
  if (typeof ask === 'string') return { kind: 'unreadable', reason: ask };
  const size: bigint = BigInt(transfer.fileSize);
  if (size > MAX_PULLED_FILE_BYTES) {
    try {
      const done: LargeSave = await saveLargeFile(safeDownloadName(transfer.fileName), size, chunksOf(transfer, ask, io), io.large);
      return { kind: done };
    } catch (error: unknown) {
      return unreadable(error);
    }
  }
  const read: ReceivedFileRead = await readReceivedFile(transfer, io, MAX_PULLED_FILE_BYTES);
  if (read.kind === 'unreadable') return read;
  io.save(read.file);
  return { kind: 'saved' };
}
