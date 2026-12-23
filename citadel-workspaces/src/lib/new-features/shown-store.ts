/**
 * Which new-feature announcements an account has been shown on this browser. Each is shown at most
 * once: claimed here, in one IndexedDB transaction, before it is drawn -- so a reload, a sign-out
 * and back, or a second window finds it taken. Kept in the app's keyValue store (every browser
 * setting is), keyed by tenant and CID as the sign-in hints are, so `alice` on two tenants is two
 * accounts. The value is a plain structured record; the CID is only in the key, as its decimal.
 *
 * A read that fails is rethrown, never taken for "not shown": treating a blocked store as absence
 * is how an announcement turns into a nag. Any stored value, even one this build cannot read,
 * counts as shown, for the same reason.
 */
import { dbGet, dbReplaceIf } from '@/lib/storage-utils';

export interface FeatureAccount {
  readonly tenant: string;
  readonly cid: bigint;
}

interface ShownRecord {
  readonly shownAt: number;
}

const PREFIX: string = 'new-features-shown';

const keyOf = (account: FeatureAccount, featureId: string): string =>
  `${PREFIX}/${encodeURIComponent(account.tenant)}/${account.cid.toString()}/${encodeURIComponent(featureId)}`;

/** The announcements among `featureIds` this account has not been shown, in the order given. */
export async function unshown(account: FeatureAccount, featureIds: readonly string[]): Promise<string[]> {
  const held: unknown[] = await Promise.all(featureIds.map((id: string): Promise<unknown> => dbGet<unknown>('keyValue', keyOf(account, id))));
  return featureIds.filter((_id: string, i: number): boolean => held[i] === undefined);
}

/**
 * Marks each of `featureIds` shown, if no window has yet; resolves with the ones this call took,
 * which are the only ones this window may show.
 */
export async function claimShowing(account: FeatureAccount, featureIds: readonly string[], now: number): Promise<string[]> {
  const record: ShownRecord = { shownAt: now };
  const taken: boolean[] = await Promise.all(featureIds.map((id: string): Promise<boolean> =>
    dbReplaceIf('keyValue', keyOf(account, id), (current: unknown): boolean => current === undefined, record)));
  return featureIds.filter((_id: string, i: number): boolean => taken[i]);
}
