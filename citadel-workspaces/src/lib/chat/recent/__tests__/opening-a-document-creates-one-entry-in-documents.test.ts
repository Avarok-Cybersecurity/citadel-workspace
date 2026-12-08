/**
 * A document opened in a direct chat is kept in /Documents of the storage the two peers share,
 * exactly one entry, recorded through the chat's recent port as use-chat-pane does when a
 * document is shown. Two real accounts over the real P2P routing.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { resetTreeReadTracking } from '@/lib/revfs/persist-tree';
import { findNode } from '@/lib/revfs/tree-queries';
import { RevfsFileState, type RevfsNode } from '@/types/revfs-types';
import type { RecentPort } from '../recent-store';
import { accounts, storeOf, ALICE, BOB } from './doubles/documents-folder-accounts';

afterEach(() => { vi.unstubAllGlobals(); resetTreeReadTracking(); });

it('opening a document in a direct chat creates exactly one entry in Documents', async () => {
  const { alice } = await accounts();
  const chat: RecentPort = storeOf(alice, BOB).forChat(ALICE, { kind: 'peer', cid: BOB });

  await chat.noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan' });

  const tree: RevfsNode = await alice.getTree(ALICE, BOB);
  expect(findNode(tree, '/Documents')?.children?.map((n: RevfsNode) => n.path)).toEqual(['/Documents/Plan']);
  expect(findNode(tree, '/Documents/Plan')?.fileState).toBe(RevfsFileState.LiveDocument);
  expect((await chat.list()).map((r) => r.id)).toEqual(['cdoc-plan']);
}, 20_000);
