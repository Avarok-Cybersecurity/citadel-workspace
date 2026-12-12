/**
 * The browser's ways to save a large file. Chromium lets the person choose a file and writes to
 * it as the chunks come, so any size goes. Elsewhere the chunks are gathered in a Blob, which the
 * browser keeps outside the page's memory, and downloaded; that has an end, so it has a limit.
 */
import { downloadBlob } from '@/lib/document-files';
import type { LargeFileIO, SaveTarget } from './large-file';

/** Where a Blob of a file's whole content is the only way: more than this may end the tab. */
const GATHERED_LIMIT: bigint = 1024n * 1024n * 1024n;

/** The File System Access API's save dialog, which TypeScript's DOM library does not declare. */
export interface FilePicking {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
}

declare global {
  interface Window extends FilePicking {}
}

const cancelled = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

const owned = (data: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(data);

async function chosenFile(pick: NonNullable<FilePicking['showSaveFilePicker']>, name: string): Promise<SaveTarget | null> {
  let handle: FileSystemFileHandle;
  try {
    handle = await pick({ suggestedName: name });
  } catch (error: unknown) {
    if (cancelled(error)) return null;
    throw error;
  }
  // What is written shows in the file only on close; abort leaves what was there before.
  const file: FileSystemWritableFileStream = await handle.createWritable();
  return {
    write: (data: Uint8Array): Promise<void> => file.write(owned(data)),
    finish: (): Promise<void> => file.close(),
    discard: (): Promise<void> => file.abort(),
  };
}

function gathered(name: string): SaveTarget {
  let parts: Blob[] = [];
  return {
    write: async (data: Uint8Array): Promise<void> => { parts.push(new Blob([owned(data)])); },
    finish: async (): Promise<void> => downloadBlob(new Blob(parts, { type: 'application/octet-stream' }), name),
    discard: async (): Promise<void> => { parts = []; },
  };
}

export function browserLargeFileIO(page: FilePicking): LargeFileIO {
  const pick: FilePicking['showSaveFilePicker'] = page.showSaveFilePicker?.bind(page);
  return pick === undefined
    ? { limit: GATHERED_LIMIT, open: async (name: string): Promise<SaveTarget> => gathered(name) }
    : { limit: null, open: (name: string): Promise<SaveTarget | null> => chosenFile(pick, name) };
}
