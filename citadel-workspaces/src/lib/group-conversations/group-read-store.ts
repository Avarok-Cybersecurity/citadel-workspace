/**
 * A peer group's read positions, kept in IndexedDB so the faces under its messages survive a reload.
 *
 * The same store and the same key shape as the transcript (group-transcript-store): the key names
 * the account, so two accounts in one browser never see each other's readers, and the group, so
 * one group's write never rewrites another's. Positions are kept in the order readers last moved,
 * which is the order the faces are drawn in, and at most MAX_KEPT of them, the most recent.
 *
 * Gone on sign-out (forgetAccountReadPositions) and when the group goes away for this account
 * (forgetGroupReads): someone who left has no business knowing how far the others read.
 */
import { dbDelete, dbGet, dbKeysWithPrefix, dbPut } from '@/lib/storage-utils';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { debugLog } from '@/lib/debug-config';

const STORE: "keyValue" = 'keyValue';
const PREFIX: string = 'group-reads:';

/** More readers than any peer group holds; the oldest beyond it are dropped. */
export const MAX_KEPT: number = 512;

/** [reader's username, the message they read up to], least recent first. */
export type KeptRead = readonly [string, string];

const accountPrefix = (account: bigint): string => `${PREFIX}${account.toString()}:`;

/** The current account, or null without a session: guessing is how one account inherits another's records. */
export function currentAccount(): bigint | null {
  return instanceManager.cid ?? null;
}

function readsKey(groupId: string): string | null {
  const own: bigint | null = currentAccount();
  return own === null ? null : `${accountPrefix(own)}${groupId}`;
}

const isKeptRead = (entry: unknown): entry is KeptRead =>
  Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && typeof entry[1] === 'string';

/** The newest MAX_KEPT entries, in order. */
export function boundReads(reads: readonly KeptRead[]): KeptRead[] {
  return reads.slice(Math.max(0, reads.length - MAX_KEPT));
}

/** The last write queued per key, so two quick writes land in the order they were made. */
const pending: Map<string, Promise<void>> = new Map<string, Promise<void>>();

function queue(key: string, write: () => Promise<void>): Promise<void> {
  const next: Promise<void> = (pending.get(key) ?? Promise.resolve()).then(write).catch((error: unknown): void => {
    debugLog('GroupReads', 'Could not store the read positions', error);
  });
  pending.set(key, next);
  return next;
}

/** Keeps `reads` as the group's positions for the CURRENT account; the key is taken now, not when the write runs. */
export function keepGroupReads(groupId: string, reads: readonly KeptRead[]): Promise<void> {
  const key: string | null = readsKey(groupId);
  if (key === null) return Promise.resolve();
  const bounded: KeptRead[] = boundReads(reads);
  return queue(key, (): Promise<void> => dbPut(STORE, key, bounded));
}

export async function loadGroupReads(groupId: string): Promise<KeptRead[]> {
  const key: string | null = readsKey(groupId);
  if (key === null) return [];
  await pending.get(key);
  try {
    const stored: unknown = await dbGet<unknown>(STORE, key);
    return Array.isArray(stored) ? boundReads(stored.filter(isKeptRead)) : [];
  } catch (error) {
    debugLog('GroupReads', 'Could not read the read positions', error);
    return [];
  }
}

export function forgetGroupReads(groupId: string): Promise<void> {
  const key: string | null = readsKey(groupId);
  if (key === null) return Promise.resolve();
  return queue(key, (): Promise<void> => dbDelete(STORE, key));
}

/** Sign-out: every group's positions for `account`. */
export async function forgetAccountReadPositions(account: bigint): Promise<void> {
  for (const key of await dbKeysWithPrefix(STORE, accountPrefix(account))) {
    await queue(key, (): Promise<void> => dbDelete(STORE, key));
  }
}
