/**
 * A new-feature announcement is shown to an account at most once on this browser: claimed in the
 * app's IndexedDB keyValue store before it is drawn, atomically, so a second window or a reload
 * finds it taken. Kept per tenant and CID, so another account here still sees it.
 *
 * IndexedDB is doubled at the storage-utils seam with the structured-clone Map double (jsdom has no
 * IndexedDB and fake-indexeddb is not a dependency); everything above dbGet/dbReplaceIf is real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h: { records: Map<string, unknown> } = vi.hoisted(() => ({ records: new Map<string, unknown>() }));
vi.mock('@/lib/storage-utils', async () => (await import('@/lib/storage/__tests__/doubles/memory-storage')).memoryStorageUtils(h.records));

import { claimShowing, unshown, type FeatureAccount } from '../shown-store';
import * as storage from '@/lib/storage-utils';

const ALICE: FeatureAccount = { tenant: 'bench.work.avarok.net', cid: 42n };
const ALICE_ELSEWHERE: FeatureAccount = { tenant: 'other.work.avarok.net', cid: 42n };
const BOB: FeatureAccount = { tenant: 'bench.work.avarok.net', cid: 18_446_744_073_709_551_557n };
const NOW: number = Date.UTC(2026, 11, 21, 9, 30);

beforeEach(() => { h.records.clear(); vi.restoreAllMocks(); });

describe('an announcement is shown once per account', () => {
  it('is unshown until it is claimed, and claimed only once', async () => {
    expect(await unshown(ALICE, ['volunteer-mode', 'other'])).toEqual(['volunteer-mode', 'other']);
    expect(await claimShowing(ALICE, ['volunteer-mode'], NOW)).toEqual(['volunteer-mode']);
    expect(await unshown(ALICE, ['volunteer-mode', 'other'])).toEqual(['other']);
    expect(await claimShowing(ALICE, ['volunteer-mode'], NOW + 1)).toEqual([]);
  });

  it('two windows claiming at once: one wins', async () => {
    const [a, b] = await Promise.all([claimShowing(ALICE, ['volunteer-mode'], NOW), claimShowing(ALICE, ['volunteer-mode'], NOW)]);
    expect([...a, ...b]).toEqual(['volunteer-mode']);
  });

  it('is kept per tenant and CID, so another account still sees it', async () => {
    await claimShowing(ALICE, ['volunteer-mode'], NOW);
    expect(await unshown(ALICE_ELSEWHERE, ['volunteer-mode'])).toEqual(['volunteer-mode']);
    expect(await unshown(BOB, ['volunteer-mode'])).toEqual(['volunteer-mode']);
  });

  it('stores a plain structured record, with the CID only in the key and never as JSON', async () => {
    await claimShowing(BOB, ['volunteer-mode'], NOW);
    const [[key, value]] = [...h.records.entries()];
    expect(key).toBe('new-features-shown/bench.work.avarok.net/18446744073709551557/volunteer-mode');
    expect(value).toEqual({ shownAt: NOW });
  });

  it('a read that fails is not "unshown": it is rethrown, so nothing is shown', async () => {
    vi.spyOn(storage, 'dbGet').mockRejectedValueOnce(new Error('IndexedDB blocked'));
    await expect(unshown(ALICE, ['volunteer-mode'])).rejects.toThrow('IndexedDB blocked');
  });

  it('a record this build cannot read counts as shown, rather than asking again', async () => {
    h.records.set('new-features-shown/bench.work.avarok.net/42/volunteer-mode', 'garbage');
    expect(await unshown(ALICE, ['volunteer-mode'])).toEqual([]);
    expect(await claimShowing(ALICE, ['volunteer-mode'], NOW)).toEqual([]);
  });
});
