/**
 * The group chat header's member faces: an AvatarGroup of the members, highest role first.
 * A tap opens the group's member list, the same panel "View members" opens.
 */

import { useMemo } from 'react';
import { membersByRank } from './members-by-rank';
import type { GroupConversation, GroupMemberWithRole } from '@/types/group';
import { AvatarGroup, type AvatarGroupPerson } from '@/components/shared/avatar-group/AvatarGroup';
import { rosterMemberName } from '@/lib/roster-peer-name';

export function GroupMemberAvatars({ group, onOpen }: { group: GroupConversation; onOpen: () => void }): JSX.Element {
  const people: readonly AvatarGroupPerson[] = useMemo(
    (): AvatarGroupPerson[] => membersByRank(group).map((m: GroupMemberWithRole): AvatarGroupPerson => ({ username: m.username, name: rosterMemberName(m), online: null })),
    [group],
  );
  return (
    <AvatarGroup
      people={people}
      total={people.length}
      layout="stack"
      size={32}
      max={5}
      surface="background"
      presence={false}
      noun={{ one: 'member', many: 'members' }}
      availablePx={null}
      onOpen={onOpen}
    />
  );
}
