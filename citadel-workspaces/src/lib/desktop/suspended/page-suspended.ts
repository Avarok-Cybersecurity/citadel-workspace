/** What an account's apps left suspended on this device, for this page: IndexedDB for the sealed records, Web Locks for which tab runs one, a channel between the tabs. */
import { errorLog } from '@/lib/debug-config';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { dbKeysWithPrefix } from '@/lib/storage-utils';
import type { DraftStorage } from '@/lib/citadel-apps/text/text-drafts';
import { forgetSuspendedOf, SuspendedApps, type LocksPort, type TabsPort } from './suspended-apps';

const STORAGE: DraftStorage = { ...browserSealedSecrets, keys: (prefix: string): Promise<string[]> => dbKeysWithPrefix('keyValue', prefix) };

/** Where a browser has no Web Locks, each tab knows of its own instances only. */
const locksOf = (locks: LockManager | undefined): LocksPort => ({
  hold: (name: string): Promise<(() => void) | null> => (locks === undefined ? Promise.resolve((): void => undefined) : new Promise((resolve, reject): void => {
    locks.request(name, { ifAvailable: true }, (lock: Lock | null): Promise<void> | undefined => {
      if (lock === null) { resolve(null); return undefined; }
      return new Promise<void>((letGo: () => void): void => resolve(letGo));
    }).catch(reject);
  })),
  held: async (): Promise<readonly string[]> => ((await locks?.query())?.held ?? []).flatMap((l: LockInfo): string[] => (l.name === undefined ? [] : [l.name])),
});

function tabsOf(account: bigint): TabsPort {
  const channel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`citadel:app-suspended:${account.toString()}`);
  return { tell: (): void => channel?.postMessage(null), onTold: (run: () => void): void => { if (channel !== null) channel.onmessage = run; } };
}

const known: Map<bigint, SuspendedApps> = new Map();
/** One for an account, for as long as the page lives. */
export function suspendedOf(account: bigint): SuspendedApps {
  const mine: SuspendedApps = known.get(account) ?? new SuspendedApps(account, {
    storage: STORAGE, locks: locksOf(typeof navigator === 'undefined' ? undefined : navigator.locks), tabs: tabsOf(account),
    now: Date.now, newId: (): string => crypto.randomUUID(), report: (what: string, detail: unknown): void => errorLog('Desktop', what, detail),
  });
  known.set(account, mine);
  return mine;
}

/** The account signed out of this browser. */
export async function forgetSuspended(account: bigint): Promise<void> {
  await forgetSuspendedOf(STORAGE, account);
  known.get(account)?.refresh();
}
