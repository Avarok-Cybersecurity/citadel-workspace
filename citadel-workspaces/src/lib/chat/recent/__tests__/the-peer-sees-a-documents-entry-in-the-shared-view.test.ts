/**
 * The entry a chat keeps in /Documents is the peer's too: it reaches their copy of the storage
 * the two share, as a live document, and their Recently opened lists it in the chat with the
 * one who opened it.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { resetTreeReadTracking } from '@/lib/revfs/persist-tree';
import { findNode } from '@/lib/revfs/tree-queries';
import { RevfsFileState } from '@/types/revfs-types';
import { accounts, folderOf, storeOf, ALICE, BOB } from './doubles/documents-folder-accounts';

afterEach(() => { vi.unstubAllGlobals(); resetTreeReadTracking(); });

it('the peer sees the Documents entry in the storage they share', async () => {
  const { alice, bob } = await accounts();
  await storeOf(alice, BOB).forChat(ALICE, { kind: 'peer', cid: BOB }).noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan' });

  expect(findNode(await bob.getTree(BOB, ALICE), '/Documents/Plan')?.fileState).toBe(RevfsFileState.LiveDocument);
  expect((await folderOf(bob, BOB, ALICE)).map((e) => e.id)).toEqual(['cdoc-plan']);
  expect((await storeOf(bob, ALICE).across(BOB)).map((r) => [r.id, r.place])).toEqual([['cdoc-plan', { kind: 'peer', cid: ALICE }]]);
}, 20_000);
