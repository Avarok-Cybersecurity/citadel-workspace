/**
 * The session this window was moved away from, while it says so (use-detached-window.tsx), or null.
 *
 * The agent refuses every request a moved-away window makes for that session, so the polls that
 * would ask again and again stop until the person brings the account back here.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export const movedAway: ValueStore<bigint | null> = createValueStore<bigint | null>('moved-away', null);

/** Whether this window may ask the agent about `cid`'s session now. */
export function mayPoll(cid: bigint): boolean {
  return movedAway.get() !== cid;
}
