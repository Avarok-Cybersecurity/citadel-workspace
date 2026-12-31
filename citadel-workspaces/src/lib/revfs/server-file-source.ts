/**
 * A file of the person's server storage as a source an app is opened on (mounted-file.ts). It is the
 * same file through a rename or a move, whoever made it: a node keeps when it was made through both,
 * and a copy has its own. So one path has one source here for as long as the page lives.
 */
import type { RevfsNode } from '@/types/revfs-types';
import type { PulledChunk } from '@/types/revfs-intents';
import type { FileAt, FileSaved, MountedFile } from '@/lib/citadel-apps/runtime/mounted-file';
import { readPulledFile } from '@/components/file-manager/pulled-file-reader';
import { findNodeByPath } from './find-node-by-path';
import type { ReplacedFile } from './server-file-versions';
import { serverTreeKey } from './tree-queries';
import type { RevfsService } from './revfs-service';

export interface ServerFile extends MountedFile {
  /** Where it is just now. */
  readonly path: () => string;
  /** Told each time it is somewhere else. */
  readonly onMoved: (told: (from: string, to: string) => void) => () => void;
}
type Files = Pick<RevfsService, 'getServerTree' | 'downloadFileFromServer' | 'readPulledChunk' | 'replaceServerFile' | 'onTreeChanged'>;

/** A file written again and again while it is read is given up on, not read for ever. */
const READS: number = 4;
const gone = (): Error => new Error('It is no longer in your files.');

function madeAt(tree: RevfsNode, at: number): RevfsNode | null {
  if (tree.type === 'file' && tree.createdAt === at) return tree;
  for (const child of tree.children ?? []) {
    const found: RevfsNode | null = madeAt(child, at);
    if (found !== null) return found;
  }
  return null;
}

function serverFile(files: Files, account: bigint, first: string, made: number): ServerFile {
  let path: string = first;
  let rev: string | null = null;
  const told: Set<(rev: string) => void> = new Set();
  const moved: Set<(from: string, to: string) => void> = new Set();
  // One uploaded in its place has another time: it is the file here now.
  const find = (tree: RevfsNode): RevfsNode | null => {
    const here: RevfsNode | null = findNodeByPath(tree, path);
    if (here?.type === 'file' && here.createdAt === made) return here;
    return madeAt(tree, made) ?? (here?.type === 'file' ? here : null);
  };
  files.onTreeChanged((key: string, tree: RevfsNode): void => {
    if (key !== serverTreeKey(account)) return;
    const node: RevfsNode | null = find(tree);
    if (node === null) return;
    if (node.path !== path) { const from: string = path; path = node.path; for (const each of [...moved]) each(from, path); }
    const now: string | undefined = node.fileMetadata?.fileId;
    if (now !== undefined && now !== rev) { rev = now; for (const each of [...told]) each(now); }
  });
  const read = async (): Promise<FileAt> => {
    for (let tries: number = 0; tries < READS; tries += 1) {
      const node: RevfsNode | null = find(await files.getServerTree(account));
      if (node?.fileMetadata === undefined) throw gone();
      const bytes: Uint8Array = node.fileMetadata.fileSize === 0 ? new Uint8Array(0) : await readPulledFile(node, {
        pull: async (of: RevfsNode): Promise<void> => { await files.downloadFileFromServer(account, of.path); },
        readChunk: (of: RevfsNode, offset: bigint, maxLen: number): Promise<PulledChunk> => files.readPulledChunk(account, null, of.path, offset, maxLen),
      });
      const after: RevfsNode | null = find(await files.getServerTree(account));
      if (after?.fileMetadata?.fileId !== node.fileMetadata.fileId) continue;
      // Shown short, it would be saved short over the whole.
      if (bytes.length !== node.fileMetadata.fileSize) throw new Error(`Only ${bytes.length} of its ${node.fileMetadata.fileSize} bytes came back. Try again.`);
      rev = node.fileMetadata.fileId;
      return { rev, bytes };
    }
    throw new Error('It is being changed somewhere else. Try again in a moment.');
  };
  return {
    path: (): string => path,
    name: (): string => path.slice(path.lastIndexOf('/') + 1),
    keptAs: `server-file:${made}`,
    read,
    save: async (base: string, bytes: Uint8Array): Promise<FileSaved> => {
      const done: ReplacedFile = await files.replaceServerFile(account, find, base, bytes);
      return done.kind === 'saved' ? { kind: 'saved', rev: done.rev } : { kind: 'changed', ...await read() };
    },
    onChanged: (each: (rev: string) => void): (() => void) => { told.add(each); return (): void => { told.delete(each); }; },
    onMoved: (each: (from: string, to: string) => void): (() => void) => { moved.add(each); return (): void => { moved.delete(each); }; },
  };
}

/** The sources of this page's server files, each made when it is first asked for. */
export class ServerFiles {
  private readonly known: Map<string, ServerFile> = new Map();

  constructor(private readonly files: Files) {}

  /** The file at `path`; rejects when there is none. */
  async at(account: bigint, path: string): Promise<ServerFile> {
    const node: RevfsNode | null = findNodeByPath(await this.files.getServerTree(account), path);
    if (node?.type !== 'file') throw gone();
    const id: string = `${account}:${node.createdAt}:${node.fileMetadata?.fileName ?? ''}`;
    const known: ServerFile | undefined = this.known.get(id);
    if (known?.path() === path) return known;
    const made: ServerFile = serverFile(this.files, account, path, node.createdAt);
    this.known.set(id, made);
    return made;
  }
}
