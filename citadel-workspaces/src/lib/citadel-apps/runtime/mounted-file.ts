/**
 * A file an app is opened on, wherever it is kept: read with the version it was, saved over that
 * version and no other, and followed while it changes somewhere else. Whoever keeps files hands one
 * to a mounted app (lib/revfs/server-file-source.ts); the app sees it as its opened file
 * (opened-file-seat.ts) and never where it is.
 */
export interface FileAt { readonly rev: string; readonly bytes: Uint8Array }
export type FileSaved = { readonly kind: 'saved'; readonly rev: string } | ({ readonly kind: 'changed' } & FileAt);

export interface MountedFile {
  /** What it is called just now, extension included. */
  readonly name: () => string;
  /** The same for the file each time it is opened, and saying nothing of where it is: what is typed and not saved is kept under it. */
  readonly keptAs: string;
  readonly read: () => Promise<FileAt>;
  /** Writes `bytes` over the version `base`; any other version is left as it is, and handed back. Rejects, in words for a person, when nothing was written. */
  readonly save: (base: string, bytes: Uint8Array) => Promise<FileSaved>;
  /** Told each version it becomes, its own saves' too; returns the stop. */
  readonly onChanged: (told: (rev: string) => void) => () => void;
}
