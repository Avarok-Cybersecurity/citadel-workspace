/**
 * A chat's live documents in its storage's /Documents folder: one entry per document, keyed by the
 * document's id, kept in place as the document is opened again or renamed. An entry is metadata
 * only (RevfsFileState.LiveDocument, LIVE_DOCUMENT_TYPE): no bytes exist anywhere, so nothing may
 * ever be downloaded or deleted for it, and opening it opens the live document in its chat.
 *
 * A client that predates entries must not be shown one it cannot draw: it applies nothing for a
 * PlaceLiveDocument op (an unknown op is acknowledged unchanged), and a SyncResponse to a
 * SyncRequest that does not name LIVE_DOCUMENTS_FEATURE leaves them out (`snapshotFor`).
 *
 * Pure (SBIO): live-document-ops.ts persists and sends what these return.
 */
import {
  DOCUMENTS_DIR, LIVE_DOCUMENT_TYPE, LIVE_DOCUMENTS_FEATURE, RevfsFileState, RevfsOpType,
  type RevfsFileMetadata, type RevfsNode, type RevfsOperation,
} from '@/types/revfs-types';
import { cloneTree, findNode, makeOpId } from './tree-queries';
import { withoutLocalRecords } from './local-records';
import { isLiveDocument } from './file-states';

export { isLiveDocument };

/** A live document as a chat names it. */
export interface LiveDocument {
  readonly id: string;
  readonly title: string;
}

/** An entry as the folder lists it: when it was last placed (opened), newest first. */
export interface LiveDocumentEntry extends LiveDocument {
  readonly path: string;
  readonly openedAt: number;
}

/** A name a folder can hold: no slashes, not empty, not a dot name. */
function entryName(title: string): string {
  const cleaned: string = title.replace(/[/\\]/g, '-').trim().slice(0, 200);
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'Untitled document' : cleaned;
}

/** `name`, or "name (2)", "name (3)"... where another entry already holds it. */
function freeName(siblings: readonly RevfsNode[], name: string, own: RevfsNode | null): string {
  const taken: Set<string> = new Set(siblings.filter((n: RevfsNode): boolean => n !== own).map((n: RevfsNode): string => n.name));
  let candidate: string = name;
  for (let n: number = 2; taken.has(candidate); n += 1) candidate = `${name} (${n})`;
  return candidate;
}

function metadata(doc: LiveDocument, placedBy: bigint): RevfsFileMetadata {
  return { fileId: doc.id, fileName: doc.title, fileSize: 0, fileType: LIVE_DOCUMENT_TYPE, virtualDirectory: '', uploadedByCid: placedBy };
}

/** Puts `entry` at `path` in `folder`, replacing the document's own entry wherever it was. */
function keep(folder: RevfsNode, path: string, meta: RevfsFileMetadata, at: number): void {
  const others: RevfsNode[] = (folder.children ?? []).filter((n: RevfsNode): boolean =>
    !(isLiveDocument(n) && n.fileMetadata?.fileId === meta.fileId) && n.path !== path);
  const name: string = path.slice(DOCUMENTS_DIR.length + 1);
  folder.children = [...others, { name, type: 'file', path, fileState: RevfsFileState.LiveDocument, fileMetadata: meta, createdAt: at, updatedAt: at }];
  folder.updatedAt = at;
}

/**
 * `tree` with `doc`'s entry kept in /Documents as opened at `at`, and the ops that make the same
 * change in the peer's copy: Mkdir first where the folder is new (a peer refuses an entry whose
 * folder it lacks), then PlaceLiveDocument. Opening it again moves its time, renaming it moves its
 * name; it is never a second entry.
 */
export function placeLiveDocument(tree: RevfsNode, doc: LiveDocument, placedBy: bigint, at: number): { tree: RevfsNode; ops: RevfsOperation[] } {
  const next: RevfsNode = cloneTree(tree);
  const ops: RevfsOperation[] = [];
  let folder: RevfsNode | null = findNode(next, DOCUMENTS_DIR);
  if (folder !== null && folder.type !== 'directory') throw new Error(`${DOCUMENTS_DIR} is a file, not a folder`);
  if (folder === null) {
    folder = { name: DOCUMENTS_DIR.slice(1), type: 'directory', path: DOCUMENTS_DIR, children: [], createdAt: at, updatedAt: at };
    next.children = [...(next.children ?? []), folder];
    ops.push({ op_id: makeOpId(), op_type: RevfsOpType.Mkdir, path: DOCUMENTS_DIR, timestamp: at });
  }
  const siblings: readonly RevfsNode[] = folder.children ?? [];
  const own: RevfsNode | null = siblings.find((n: RevfsNode): boolean => isLiveDocument(n) && n.fileMetadata?.fileId === doc.id) ?? null;
  const wanted: string = entryName(doc.title);
  const name: string = own !== null && own.name.startsWith(wanted) && own.fileMetadata?.fileName === doc.title ? own.name : freeName(siblings, wanted, own);
  const path: string = `${DOCUMENTS_DIR}/${name}`;
  const meta: RevfsFileMetadata = metadata(doc, own?.fileMetadata?.uploadedByCid ?? placedBy);
  keep(folder, path, meta, at);
  ops.push({ op_id: makeOpId(), op_type: RevfsOpType.PlaceLiveDocument, path, metadata: meta, timestamp: at });
  return { tree: next, ops };
}

/**
 * A peer's PlaceLiveDocument, applied to our copy. Refused (null) where it is not one: no folder,
 * a target that is a folder, or metadata of another type, which would plant a byte-less "file".
 */
export function applyPlaceLiveDocument(tree: RevfsNode, op: RevfsOperation): RevfsNode | null {
  const meta: RevfsFileMetadata | undefined = op.metadata;
  if (meta === undefined || meta.fileType !== LIVE_DOCUMENT_TYPE || !op.path.startsWith(`${DOCUMENTS_DIR}/`)) return null;
  const next: RevfsNode = cloneTree(tree);
  const folder: RevfsNode | null = findNode(next, DOCUMENTS_DIR);
  const target: RevfsNode | null = findNode(next, op.path);
  if (folder === null || folder.type !== 'directory' || (target !== null && !isLiveDocument(target))) return null;
  keep(folder, op.path, meta, op.timestamp);
  return next;
}

/** The /Documents entries of `tree`, last opened first. */
export function liveDocumentsIn(tree: RevfsNode): LiveDocumentEntry[] {
  return (findNode(tree, DOCUMENTS_DIR)?.children ?? [])
    .filter(isLiveDocument)
    .flatMap((n: RevfsNode): LiveDocumentEntry[] => n.fileMetadata === undefined ? [] : [{ id: n.fileMetadata.fileId, title: n.fileMetadata.fileName, path: n.path, openedAt: n.updatedAt }])
    .sort((a: LiveDocumentEntry, b: LiveDocumentEntry): number => b.openedAt - a.openedAt);
}

function withoutLiveDocuments(node: RevfsNode): RevfsNode {
  return node.children === undefined ? node : { ...node, children: node.children.filter((c: RevfsNode): boolean => !isLiveDocument(c)).map(withoutLiveDocuments) };
}

/** What a SyncResponse to `request` carries: never the local records; entries only to a client that shows them. */
export function snapshotFor(tree: RevfsNode, request: RevfsOperation): RevfsNode {
  const shared: RevfsNode = withoutLocalRecords(tree);
  return request.features?.includes(LIVE_DOCUMENTS_FEATURE) === true ? shared : withoutLiveDocuments(shared);
}
