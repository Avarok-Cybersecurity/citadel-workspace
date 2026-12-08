/**
 * Keeping a live document's entry in /Documents (live-documents.ts): the peer's storage, where
 * both see it, or the account's own server tree for the scratchpad, which has no peer. The local
 * half is persisted first either way; the peer's ack is returned, and a missing one is queued.
 */
import type { RevfsNode, RevfsOperation } from '@/types/revfs-types';
import { peerTreeKey, serverTreeKey } from './tree-queries';
import { placeLiveDocument, type LiveDocument } from './live-documents';
import { persistTree } from './persist-tree';
import type { DirOpsContext } from './revfs-dir-ops';

export type { LiveDocument };

export async function peerPlaceLiveDocument(ctx: DirOpsContext, myCid: bigint, peerCid: bigint, doc: LiveDocument, at: number): Promise<boolean> {
  const key: string = peerTreeKey(myCid, peerCid);
  const tree: RevfsNode = await ctx.getTree(myCid, peerCid);
  const placed: { tree: RevfsNode; ops: RevfsOperation[] } = placeLiveDocument(tree, doc, myCid, at);
  ctx.state.setTree(key, placed.tree);
  await persistTree(ctx.ensureIO(), key, placed.tree);
  let acked: boolean = true;
  // In order: the folder's Mkdir, where it is new, before the entry it holds.
  for (const op of placed.ops) acked = (await ctx.sendAndAwaitAck(peerCid, op, key)) && acked;
  return acked;
}

export async function serverPlaceLiveDocument(ctx: DirOpsContext, myCid: bigint, doc: LiveDocument, at: number): Promise<void> {
  const key: string = serverTreeKey(myCid);
  const tree: RevfsNode = await ctx.getServerTree(myCid);
  const placed: RevfsNode = placeLiveDocument(tree, doc, myCid, at).tree;
  ctx.state.setTree(key, placed);
  await persistTree(ctx.ensureIO(), key, placed);
}
