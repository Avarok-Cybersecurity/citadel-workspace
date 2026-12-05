/**
 * Opening a document again, without its title, or after it was renamed, keeps its one entry in
 * /Documents in place: the newest time, the newest name, never a second entry.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { resetTreeReadTracking } from '@/lib/revfs/persist-tree';
import type { LiveDocumentEntry } from '@/lib/revfs/live-documents';
import type { RecentPort } from '../recent-store';
import { accounts, folderOf, storeOf, ALICE, BOB } from './doubles/documents-folder-accounts';

afterEach(() => { vi.unstubAllGlobals(); resetTreeReadTracking(); });

it('reopening a document, or renaming it, does not duplicate its entry in Documents', async () => {
  const { alice } = await accounts();
  const chat: RecentPort = storeOf(alice, BOB).forChat(ALICE, { kind: 'peer', cid: BOB });
  await chat.noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan' });
  await chat.noteOpened({ kind: 'document', id: 'cdoc-notes', title: 'Notes' });

  await chat.noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan' });
  await chat.noteOpened({ kind: 'document', id: 'cdoc-plan', title: null });
  await chat.noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan v2' });

  const kept: LiveDocumentEntry[] = await folderOf(alice, ALICE, BOB);
  expect(kept.map((e) => [e.id, e.path])).toEqual([['cdoc-plan', '/Documents/Plan v2'], ['cdoc-notes', '/Documents/Notes']]);
  expect((await chat.list()).map((r) => r.title)).toEqual(['Plan v2', 'Notes']);
}, 20_000);
