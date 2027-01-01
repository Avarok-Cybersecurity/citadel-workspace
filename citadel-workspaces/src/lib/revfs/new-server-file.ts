/**
 * A file made in the person's own storage, in a folder that may not be there yet: every folder on
 * the way is made first, and nothing that is there is written over. Rejects, in words for a
 * person, when it was not made.
 */
import type { RevfsNode } from '@/types/revfs-types';
import { foldersTo } from '@/lib/desktop/desk-files';
import { findNodeByPath } from './find-node-by-path';
import type { RevfsService } from './revfs-service';

export type FileMaker = Pick<RevfsService, 'getServerTree' | 'serverMkdir' | 'uploadFileToServer'>;

/** The path it is at. */
export async function newServerFile(files: FileMaker, account: bigint, folder: string, name: string, bytes: Uint8Array): Promise<string> {
  const tree: RevfsNode = await files.getServerTree(account);
  const path: string = `${folder}/${name}`;
  if (findNodeByPath(tree, path) !== null) throw new Error(`“${name}” is already there. Give it another name.`);
  for (const each of foldersTo(folder)) if (findNodeByPath(tree, each) === null) await files.serverMkdir(account, each);
  await files.uploadFileToServer(account, folder, name, { fileId: crypto.randomUUID(), fileName: name, fileSize: bytes.byteLength, fileType: '', virtualDirectory: folder, uploadedByCid: account }, bytes);
  return path;
}

/** What is in `folder` already, by name. */
export async function namesIn(files: Pick<RevfsService, 'getServerTree'>, account: bigint, folder: string): Promise<ReadonlySet<string>> {
  const node: RevfsNode | null = findNodeByPath(await files.getServerTree(account), folder);
  return new Set((node?.children ?? []).map((n: RevfsNode): string => n.name));
}
