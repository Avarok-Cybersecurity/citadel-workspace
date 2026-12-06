/**
 * Two real accounts (lib/revfs/__tests__/two-accounts.ts) with the app's recent store over their
 * Documents folders. Bob's engine is the app's singleton, bound to the first Alice it meets, so a
 * test file builds this once.
 */
import { twoAccounts, type TwoAccounts } from '@/lib/revfs/__tests__/two-accounts';
import { liveDocumentsIn, type LiveDocumentEntry } from '@/lib/revfs/live-documents';
import type { RevfsService } from '@/lib/revfs/revfs-service';
import { folderBackedRecentStore } from '../../documents-folder';
import { documentsFoldersOver } from '../../revfs-documents-folders';
import type { RecentStore } from '../../recent-store';
import { memoryRecentStore } from './memory-recent-store';

export { ALICE, BOB } from '@/lib/revfs/__tests__/two-accounts';

/** A clock that moves a second each read, so every open is later than the one before. */
function ticking(): () => number {
  let t: number = 1_800_000_000_000;
  return (): number => (t += 1000);
}

/** `service`'s recent store, its Recently opened reading the folder it shares with `peer`. */
export function storeOf(service: RevfsService, peer: bigint): RecentStore {
  const now: () => number = ticking();
  return folderBackedRecentStore({ inner: memoryRecentStore(now), folders: documentsFoldersOver(async () => service), peers: () => [peer], now });
}

export async function folderOf(service: RevfsService, me: bigint, peer: bigint): Promise<LiveDocumentEntry[]> {
  return liveDocumentsIn(await service.getTree(me, peer));
}

export async function accounts(): Promise<TwoAccounts> {
  return twoAccounts();
}
