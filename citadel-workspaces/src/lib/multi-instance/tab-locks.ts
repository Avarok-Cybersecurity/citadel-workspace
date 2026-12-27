import { INTERVAL } from '@/lib/timeout-constants';

const TAB_GROUP: string = 'citadel:tab-group';
const FIRST_CLAIM: string = 'citadel:first-claim';

/**
 * Every tab holds one shared lock from start-up until it goes, so the browser can say how many are open. Nothing
 * reads the count yet: a tab of a release before this one holds no lock and may be the leader, so a count of one
 * does not prove a tab is alone. Once every open tab takes it, a lone tab need not wait out the election.
 */
export function joinTabGroup(locks: LockManager | undefined): void {
  if (locks === undefined) return;
  // Never released here: the browser releases it with the tab.
  locks.request(TAB_GROUP, { mode: 'shared' }, (): Promise<never> => new Promise<never>((): void => {}))
    .catch((e: unknown): void => console.warn('This tab could not be counted among the open ones', e));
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
