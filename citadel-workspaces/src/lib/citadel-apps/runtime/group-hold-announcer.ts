/**
 * The page's side of the leader's group holds (multi-instance/group-holds.ts): which topic groups
 * this page holds, declared to the leader so another tab's leave does not take this page's apps
 * out of them, and declared again whenever leadership changes, since a new leader starts empty.
 *
 * The page's own count stays where it was (install-plane-registry.ts): a group is held from its
 * first holder on the page and let go with its last. `holdingSeat` reports those two moments.
 * Letting go needs no declaration: the page's `GroupLeave` that follows is the release.
 *
 * Pure over the injected send and leadership signal.
 */
import { groupIdToKey } from '@/lib/group-conversations/group-key';
import { GROUP_HOLD } from '@/lib/multi-instance/group-holds';
import type { PlaneSeat } from './install-plane-registry';

export interface GroupHoldAnnouncer {
  readonly held: (cid: bigint, groupId: string) => void;
  readonly released: (cid: bigint, groupId: string) => void;
}

export function groupHoldAnnouncer(send: (request: Record<string, unknown>) => Promise<void>, leaderChanges: (listener: () => void) => () => void): GroupHoldAnnouncer {
  const holds: Map<string, { readonly cid: bigint; readonly groupId: string }> = new Map();
  const declare = (cid: bigint, groupId: string): void => {
    void send({ [GROUP_HOLD]: { cid, group_key: groupIdToKey(groupId) } }).catch((): void => undefined);
  };
  leaderChanges((): void => { for (const h of holds.values()) declare(h.cid, h.groupId); });
  return {
    held: (cid: bigint, groupId: string): void => {
      const key: string = `${cid.toString()}|${groupId}`;
      if (holds.has(key)) return;
      holds.set(key, { cid, groupId });
      declare(cid, groupId);
    },
    released: (cid: bigint, groupId: string): void => { holds.delete(`${cid.toString()}|${groupId}`); },
  };
}

/** `seat`, reporting to `holds` when the page first holds a topic's group and when it lets it go. */
export function holdingSeat(seat: PlaneSeat, cid: bigint, holds: GroupHoldAnnouncer): PlaneSeat {
  return {
    ...seat,
    holdTopic: async (name: string, open: () => Promise<string | null>): Promise<string | null> => {
      const groupId: string | null = await seat.holdTopic(name, open);
      if (groupId !== null) holds.held(cid, groupId);
      return groupId;
    },
    releaseTopic: (name: string): string | null => {
      const groupId: string | null = seat.releaseTopic(name);
      if (groupId !== null) holds.released(cid, groupId);
      return groupId;
    },
  };
}
