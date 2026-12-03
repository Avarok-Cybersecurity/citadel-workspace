/**
 * Files waiting in a composer to go with the next Send.
 *
 * A drop or a pick adds every file it carries; each one's x takes out only that one; Send sends
 * them through the conversation's one file-send entry, in order. Plain data and plain functions:
 * the send is passed in, so the rules need no I/O to test.
 *
 * Ids come from a counter held in the list, never reused, so an x pressed for an item that has
 * already gone cannot clear a newer one, and the same file dropped twice is two items.
 */

export interface StagedFile {
  readonly id: number;
  readonly file: File;
}

export interface StagedFiles {
  readonly files: readonly StagedFile[];
  /** The id the next staged file takes. */
  readonly nextId: number;
}

export const NO_STAGED_FILES: StagedFiles = { files: [], nextId: 1 };

export function stage(staged: StagedFiles, files: readonly File[]): StagedFiles {
  const added: StagedFile[] = files.map((file: File, i: number): StagedFile => ({ id: staged.nextId + i, file }));
  return { files: [...staged.files, ...added], nextId: staged.nextId + files.length };
}

export function unstage(staged: StagedFiles, id: number): StagedFiles {
  if (!staged.files.some((s: StagedFile): boolean => s.id === id)) return staged;
  return { ...staged, files: staged.files.filter((s: StagedFile): boolean => s.id !== id) };
}

/** Removes the items that were sent, by id; anything staged meanwhile stays. */
export function unstageSent(staged: StagedFiles, sent: readonly number[]): StagedFiles {
  const gone: ReadonlySet<number> = new Set(sent);
  return { ...staged, files: staged.files.filter((s: StagedFile): boolean => !gone.has(s.id)) };
}

/**
 * Sends each file in turn and returns the ids of those that went. A file whose send rejects is
 * left out, so it stays staged to try again: the send entry has already told the person why (it
 * toasts its own failures), so the rejection is answered, not hidden.
 */
export async function sendStaged(files: readonly StagedFile[], send: (file: File) => Promise<void>): Promise<readonly number[]> {
  const sent: number[] = [];
  for (const staged of files) {
    try {
      await send(staged.file);
      sent.push(staged.id);
    } catch {
      // Reported by the send entry; the item stays for another Send.
    }
  }
  return sent;
}
