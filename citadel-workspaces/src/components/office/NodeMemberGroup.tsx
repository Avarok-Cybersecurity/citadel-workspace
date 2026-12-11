/**
 * The node's people in its top bar, beside its name: their faces, or a count, and the full list on a tap.
 *
 * The list is the caller's `useDomainMembers` answer -- the same hook and order as the sidebar's --
 * so the bar and the sidebar never disagree about who is here. Presence goes through lib/presence.ts.
 *
 * | Roster                         | Renders                                         |
 * | loading                        | one pulsing circle, hidden from assistive tech  |
 * | loaded, nobody                 | nothing                                         |
 * | hidden by an admin             | nothing, not even a count                       |
 * | unavailable                    | nothing; the sidebar says why                   |
 */
import { useMemo, useState } from 'react';
import { AvatarGroup, type AvatarGroupPerson } from '@/components/shared/avatar-group/AvatarGroup';
import { NodeMembersDialog } from '@/components/member/NodeMembersDialog';
import { nodeMembersLabel } from '@/components/layout/sidebar/members-section-label';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { isMemberOnline } from '@/lib/presence';
import { NODE_GROUP_SIZE } from './top-bar-room';
import type { DomainMembers } from '@/hooks/use-domain-members';
import type { WorkspaceMember } from '@/types/workspace-entities';

/** Whether the bar shows a group for this roster at all (and so folds the trail on a phone). */
export function rosterHasGroup(roster: DomainMembers): boolean {
  return !roster.isLoadingMembers && !roster.membersUnavailable && !roster.membersHidden && roster.members.length > 0;
}

interface NodeMemberGroupProps {
  /** The node on screen; null is the workspace itself. */
  nodeId: string | null;
  roster: DomainMembers;
  /** The width the bar leaves it (use-top-bar-room.ts). */
  availablePx: number;
}

export function NodeMemberGroup({ nodeId, roster, availablePx }: NodeMemberGroupProps): JSX.Element | null {
  const { state } = useWorkspace();
  const [open, setOpen] = useState(false);
  const people: readonly AvatarGroupPerson[] = useMemo(
    (): AvatarGroupPerson[] => roster.members.map((m: WorkspaceMember): AvatarGroupPerson => ({
      username: m.username, name: m.displayName || m.username, online: isMemberOnline(m.username),
    })),
    [roster.members],
  );
  if (roster.isLoadingMembers) {
    return availablePx < NODE_GROUP_SIZE ? null : <span aria-hidden="true" className="h-[28px] w-[28px] shrink-0 rounded-full bg-muted motion-safe:animate-pulse" data-testid="avatar-group-loading" />;
  }
  if (!rosterHasGroup(roster)) return null;
  return (
    <>
      <AvatarGroup
        people={people}
        total={people.length}
        layout="stack"
        size={NODE_GROUP_SIZE}
        max={5}
        surface="card"
        presence
        noun={{ one: 'member', many: 'members' }}
        availablePx={availablePx}
        onOpen={() => setOpen(true)}
      />
      <NodeMembersDialog open={open} onOpenChange={setOpen} nodeId={nodeId} people={{ members: roster.members }} title={nodeMembersLabel(nodeId === null ? undefined : state.nodes[nodeId])} />
    </>
  );
}
