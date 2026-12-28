/**
 * Whether this browser gave its accounts to an installed agent that copies nothing back, and as of
 * when its own copy is current. While that stands, the copy only grows older and the page never
 * starts its own agent from it by itself (installed-agent-evidence.ts): the person may, told its age.
 *
 * It ends when the browser's agent runs the accounts again, or an installed agent copies back. Kept
 * past a reload; the store's lease cannot say it, since one that copied back until it quit reads the same.
 */
import { indexedDbGivenCopyRecord, type GivenCopyPort } from '@/lib/loopback-wt/idb-hash-store';
import { theChoiceIsSpent } from './installed-agent-recovery';

export interface GivenCopy {
  /** Until when the copy was current (ms since the epoch); null where the accounts are not given away. */
  currentUntilMs(): Promise<number | null>;
  given(currentUntilMs: number): Promise<void>;
  over(): Promise<void>;
}

export function givenCopy(port: GivenCopyPort, forgetTheChoice: () => void): GivenCopy {
  // Asked at every copy made: the store is written once.
  let knownOver: boolean = false;
  return {
    currentUntilMs: (): Promise<number | null> => port.read(),
    given: async (currentUntilMs: number): Promise<void> => {
      knownOver = false;
      // What the person chose was for the time before: the agent has the accounts again.
      forgetTheChoice();
      // Told again by every agent that comes back: the copy is as old as at the first.
      if (await port.read() === null) await port.write(currentUntilMs);
    },
    over: async (): Promise<void> => {
      if (knownOver) return;
      await port.clear();
      knownOver = true;
    },
  };
}

/** This browser's; opened lazily, so a phone (no installed agent) reads nothing before it runs its own. */
let pages: GivenCopy | null = null;
export function givenCopyHere(): GivenCopy {
  pages ??= givenCopy(indexedDbGivenCopyRecord(window.indexedDB), theChoiceIsSpent);
  return pages;
}

const notKept = (error: unknown): void => console.error('[handover] whether this browser gave its accounts away could not be kept:', error);

export function accountsGivenForGood(currentUntilMs: number): void {
  givenCopyHere().given(currentUntilMs).catch(notKept);
}

export function accountsNoLongerGiven(): void {
  givenCopyHere().over().catch(notKept);
}
