/**
 * The scratchpad has no peer: a document opened there is kept in /Documents of the account's own
 * storage, never the storage shared with a peer, and Recently opened lists it in the scratchpad.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { resetTreeReadTracking } from '@/lib/revfs/persist-tree';
import { liveDocumentsIn } from '@/lib/revfs/live-documents';
import type { RecentStore } from '../recent-store';
import { accounts, folderOf, storeOf, ALICE, BOB } from './doubles/documents-folder-accounts';

afterEach(() => { vi.unstubAllGlobals(); resetTreeReadTracking(); });

it('a document opened in the scratchpad is kept in the account\'s own Documents', async () => {
  const { alice } = await accounts();
  const store: RecentStore = storeOf(alice, BOB);
  await store.forChat(ALICE, { kind: 'scratchpad', cid: ALICE }).noteOpened({ kind: 'document', id: 'cdoc-mine', title: 'Mine' });

  expect(liveDocumentsIn(await alice.getServerTree(ALICE)).map((e) => e.id)).toEqual(['cdoc-mine']);
  expect(await folderOf(alice, ALICE, BOB)).toEqual([]);
  expect((await store.across(ALICE)).map((r) => [r.id, r.place])).toEqual([['cdoc-mine', { kind: 'scratchpad', cid: ALICE }]]);
}, 20_000);
