/**
 * A live document in a storage's /Documents folder is not "0 B" (owner, 2026-12-14: "xact", From You, 0 B,
 * in Server › Documents, for a document with contents).
 *
 * Its entry is a pointer to a document kept live in its chat: placeLiveDocument records no byte length,
 * and the list, the tiles and the inspector each drew the metadata's fileSize of 0 as "0 B". The entry
 * here is the real one placeLiveDocument makes, at the path the file manager lists.
 */
import { describe, it, expect } from 'vitest';
import { createDefaultTree } from '@/lib/revfs/tree-operations';
import { placeLiveDocument } from '@/lib/revfs/live-documents';
import { findNode } from '@/lib/revfs/tree-queries';
import { RevfsFileState, type RevfsNode } from '@/types/revfs-types';
import { itemSize, LIVE_DOCUMENT_SIZE } from '../vfs-item-view';

const ME: bigint = 7n;

function file(fileSize: number): RevfsNode {
  return {
    name: 'notes.txt', type: 'file', path: '/notes.txt', fileState: RevfsFileState.ServerStored, createdAt: 1, updatedAt: 1,
    fileMetadata: { fileId: 'f1', fileName: 'notes.txt', fileSize, fileType: 'text/plain', virtualDirectory: '', uploadedByCid: ME },
  };
}

describe("an item's size", () => {
  it('a live document says it is one, not "0 B"', () => {
    const tree: RevfsNode = placeLiveDocument(createDefaultTree(), { id: 'cdoc-xact', title: 'xact' }, ME, 1).tree;
    const entry: RevfsNode | null = findNode(tree, '/Documents/xact');
    expect(entry).not.toBeNull();
    expect(itemSize(entry as RevfsNode)).toBe(LIVE_DOCUMENT_SIZE);
  });

  it('a stored file says its length, and an empty one still says "0 B" (control: the rule is the entry, not the zero)', () => {
    expect(itemSize(file(2048))).toBe('2 KB');
    expect(itemSize(file(0))).toBe('0 B');
  });

  it('a folder says how many items it holds', () => {
    const tree: RevfsNode = placeLiveDocument(createDefaultTree(), { id: 'cdoc-xact', title: 'xact' }, ME, 1).tree;
    expect(itemSize(findNode(tree, '/Documents') as RevfsNode)).toBe('1 item');
  });
});
