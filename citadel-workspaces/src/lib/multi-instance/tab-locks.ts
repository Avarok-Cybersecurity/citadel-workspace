import { INTERVAL } from '@/lib/timeout-constants';

/**
 * Is this the only tab of the app open in this browser? Every tab holds one shared lock from start-up until it
 * goes, and the browser says how many hold it. The lock is taken before the count is read, so of two tabs opening
 * together at least one sees the other. `false` also means "could not tell": the caller then waits as it would
 * for a tab it knows of.
 */
const TAB_GROUP: string = 'citadel:tab-group';
const FIRST_CLAIM: string = 'citadel:first-claim';

export async function isOnlyTab(locks: LockManager | undefined): Promise<boolean> {
  if (locks === undefined) return false;
  try {
    await new Promise<void>((held: () => void, refused: (e: unknown) => void): void => {
      // Never released here: the browser releases it with the tab.
      locks.request(TAB_GROUP, { mode: 'shared' }, (): Promise<never> => { held(); return new Promise<never>((): void => {}); }).catch(refused);
    });
    const { held }: LockManagerSnapshot = await locks.query();
    return held?.filter((l: LockInfo): boolean => l.name === TAB_GROUP).length === 1;
  } catch (e: unknown) {
    console.warn('Whether another tab is open could not be read; waiting for one to answer instead', e);
    return false;
  }
}

/**
 * Runs `claim` when it is this tab's turn. Tabs with no leader to ask claim one at a time, and each keeps its turn
 * until the others have heard of it: tabs that opened together end their wait in the same instant, and both led.
 * `claim` decides, when its turn comes, whether there is still anything to claim. A turn that never comes (a tab
 * frozen in its own) is not waited for past the leader timeout.
 */
export async function claimInTurn(locks: LockManager | undefined, claim: () => void): Promise<void> {
  if (locks === undefined) return claim();
  let claimed: boolean = false;
  try {
    await locks.request(FIRST_CLAIM, { signal: AbortSignal.timeout(INTERVAL.LEADER_TIMEOUT_MS) }, async (): Promise<void> => {
      claimed = true;
      claim();
      await new Promise<void>((heard: () => void): void => { setTimeout(heard, INTERVAL.LEADER_CHALLENGE_MS); });
    });
  } catch (e: unknown) {
    if (claimed) throw e;
    console.warn('No turn to claim leadership came; claiming without one', e);
    claim();
  }
}
