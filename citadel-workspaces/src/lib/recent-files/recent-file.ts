/**
 * The files this account opened, for the sidebar's list under Files (owner, 2026-12-14). A file is
 * where it is stored and its path there: the server, or a peer by CID, and a path in that storage,
 * which is exactly what a file manager link names (lib/file-manager-location.ts). Opening it again
 * moves its one entry to the top. Only opens are kept, never edits or saves.
 *
 * Pure (SBIO): the store is recent-files-store.ts. Kept as written (IndexedDB's structured clone
 * keeps a CID a bigint), and read back through `readRecentFiles`, which refuses any other shape.
 */
import { normalizePath } from '@/lib/revfs/tree-queries';

/** How many the sidebar shows under Files. */
export const RECENT_FILES_SHOWN: number = 5;

/** How many are kept: enough that removing a few still leaves the sidebar full. */
export const RECENT_FILES_KEPT: number = 20;

export const RECENT_FILES_VERSION: number = 1;

/** Whose storage the file is in: the server, or the storage this account shares with a peer. */
export type RecentTarget =
  | { readonly kind: 'server' }
  | { readonly kind: 'peer'; readonly cid: bigint };

/** A file's identity: its target and its path there. */
export interface FileRef {
  readonly target: RecentTarget;
  readonly path: string;
}

export interface RecentFile extends FileRef {
  /** The file's name as it was opened, for the row. */
  readonly name: string;
  /**
   * A peer's name as the file manager showed it when the file was opened, null for the server: what
   * the row says when the roster does not know them (still loading, or no longer a peer). The
   * roster's name wins whenever it has one.
   */
  readonly peerName: string | null;
  /** The app it was opened in (`docs`, or an installed app's id). */
  readonly app: string;
  /** Wall-clock milliseconds. */
  readonly openedAt: number;
}

export function sameFile(a: FileRef, b: FileRef): boolean {
  if (a.path !== b.path || a.target.kind !== b.target.kind) return false;
  return a.target.kind === 'server' || (b.target.kind === 'peer' && a.target.cid === b.target.cid);
}

/** One string per file, for a React key or a map key in memory; never kept. */
export function fileKey(ref: FileRef): string {
  return `${ref.target.kind === 'server' ? 'server' : `peer:${ref.target.cid.toString()}`}:${ref.path}`;
}

/** `list` with `opened` first and no other entry for its file, the least recent dropped past the cap. */
export function noteOpen(list: readonly RecentFile[], opened: RecentFile): RecentFile[] {
  return [opened, ...list.filter((f: RecentFile): boolean => !sameFile(f, opened))]
    .sort((a: RecentFile, b: RecentFile): number => b.openedAt - a.openedAt)
    .slice(0, RECENT_FILES_KEPT);
}

export function withoutFile(list: readonly RecentFile[], ref: FileRef): RecentFile[] {
  return list.filter((f: RecentFile): boolean => !sameFile(f, ref));
}

/** A file's path as a link names it: absolute, normalised, and not the top folder. */
export function isFilePath(value: unknown): value is string {
  return typeof value === 'string' && value !== '/' && !value.includes('\0') && normalizePath(value) === value;
}

export function readTarget(value: unknown): RecentTarget | null {
  if (typeof value !== 'object' || value === null) return null;
  const t: Record<string, unknown> = value as Record<string, unknown>;
  if (t.kind === 'server') return { kind: 'server' };
  if (t.kind === 'peer' && typeof t.cid === 'bigint' && t.cid > 0n) return { kind: 'peer', cid: t.cid };
  return null;
}

const SHAPE: string = 'the recent files list is not in the shape this client writes';

/** A peer's kept name: a string or null for a peer, always null for the server. */
function readPeerName(target: RecentTarget, value: unknown): string | null | undefined {
  if (value === null) return null;
  return target.kind === 'peer' && typeof value === 'string' ? value : undefined;
}

function readFile(value: unknown): RecentFile {
  if (typeof value !== 'object' || value === null) throw new Error(SHAPE);
  const f: Record<string, unknown> = value as Record<string, unknown>;
  const target: RecentTarget | null = readTarget(f.target);
  if (target === null) throw new Error(SHAPE);
  const peerName: string | null | undefined = readPeerName(target, f.peerName);
  if (peerName === undefined || !isFilePath(f.path) || typeof f.name !== 'string' || typeof f.app !== 'string'
    || typeof f.openedAt !== 'number' || !Number.isFinite(f.openedAt)) throw new Error(SHAPE);
  return { target, path: f.path, name: f.name, peerName, app: f.app, openedAt: f.openedAt };
}

/** What the store holds, read; nothing kept reads as an empty list, any other shape throws. */
export function readRecentFiles(value: unknown): RecentFile[] {
  if (value === undefined) return [];
  if (typeof value !== 'object' || value === null) throw new Error(SHAPE);
  const v: Record<string, unknown> = value as Record<string, unknown>;
  if (v.version !== RECENT_FILES_VERSION) throw new Error(`the recent files list was written in another layout (version ${String(v.version)}; this client reads ${RECENT_FILES_VERSION})`);
  if (!Array.isArray(v.files)) throw new Error(SHAPE);
  return v.files.map(readFile);
}
