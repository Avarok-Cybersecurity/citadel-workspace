/**
 * A file of the server storage written over the version it was read as, and no other. A version is
 * the node's `fileId`, new with every write. The file is found inside the lock, in the tree as it
 * is on disk: another window may have renamed, moved or written it since this one looked.
 */
import type { RevfsNode, RevfsFileMetadata, TreeKey } from '@/types/revfs-types';
import type { RevfsIntentResult } from '@/types/revfs-intents';
import { cloneTree, findNode, now, serverTreeKey } from './tree-queries';
import { byteKeyFor, countByteKeyRefs } from './tree-byte-refs';
import { isTreeWritten, markTreeRead, persistTree } from './persist-tree';
import type { FileOpsContext } from './revfs-server-file-ops';

export type FindFile = (tree: RevfsNode) => RevfsNode | null;
/** `changed`: nothing was written, the file is now the version `rev`. */
export interface ReplacedFile { readonly kind: 'saved' | 'changed'; readonly rev: string }

/** The tree as another window may have left it on disk, unless this one holds changes that never got there. */
export async function rereadServerTree(ctx: FileOpsContext, myCid: bigint): Promise<RevfsNode> {
  const key: TreeKey = serverTreeKey(myCid);
  const held: RevfsNode = await ctx.getServerTree(myCid);
  if (!isTreeWritten(key)) return held;
  const read: RevfsIntentResult = await ctx.ensureIO().execute({ type: 'load-tree', treeKey: key });
  if (read.type !== 'load-tree' || read.unreadable) throw new Error('This browser could not read its saved file list. Nothing was changed.');
  if (read.tree === null) return held;
  markTreeRead(key);
  ctx.state.setTree(key, read.tree);
  return read.tree;
}

export async function replaceServerFile(ctx: FileOpsContext, myCid: bigint, find: FindFile, base: string, content: Uint8Array): Promise<ReplacedFile> {
  const key: TreeKey = serverTreeKey(myCid);
  const tree: RevfsNode = await rereadServerTree(ctx, myCid);
  const node: RevfsNode | null = find(tree);
  const was: RevfsFileMetadata | undefined = node?.fileMetadata;
  if (node === null || was === undefined) throw new Error('It is no longer in your files.');
  if (was.fileId !== base) return { kind: 'changed', rev: was.fileId };

  const rev: string = crypto.randomUUID();
  // A renamed file keeps its key, so its bytes are written over, not left behind under it. One that
  // shares its bytes with a copy gets a key of its own: the copy keeps what it has.
  const byteKey: string = countByteKeyRefs(tree, was.virtualDirectory) === 1 ? was.virtualDirectory : byteKeyFor(tree, `${node.path}.${rev}`, rev);
  const sent: RevfsIntentResult = await ctx.ensureIO().execute({
    type: 'backend-send-file', cid: myCid, peerCid: null, fileName: node.name, content, virtualDir: byteKey, pushId: rev,
  });
  if (sent.type !== 'backend-send-file') throw new Error(`The save was answered with ${sent.type}.`);
  if (!sent.success) throw new Error(`The server did not take it. ${sent.reason}`);

  const next: RevfsNode = cloneTree(tree);
  const written: RevfsNode | null = findNode(next, node.path);
  if (written === null) throw new Error('It is no longer in your files.');
  written.fileMetadata = { ...was, fileId: rev, fileSize: content.byteLength, virtualDirectory: byteKey };
  written.updatedAt = now();
  ctx.state.setTree(key, next);
  await persistTree(ctx.ensureIO(), key, next);
  return { kind: 'saved', rev };
}
