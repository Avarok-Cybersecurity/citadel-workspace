/**
 * GroupConversationRow Component
 *
 * Displays a group conversation in the sidebar with overlapping member avatars.
 * Used in the Conversations section alongside P2P direct messages.
 */

import { useMemo } from 'react';
import { AvatarGroup, type AvatarGroupPerson } from '@/components/shared/avatar-group/AvatarGroup';
import { rosterMemberName } from '@/lib/roster-peer-name';
import { useGroupPermissions } from '@/hooks/use-group-permissions';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import { SidebarMenuItem, SidebarMenuButton } from '@/components/ui/sidebar';
import { rowClass } from './selected-row';
import { Badge } from '@/components/ui/badge';
import { membersByRank } from '@/components/chat/members-by-rank';
import type { GroupConversation, GroupMemberWithRole } from '@/types/group';
import { formatUnreadCount } from '@/lib/format-unread';

// ============================================================================
// Types
// ============================================================================

interface GroupConversationRowProps {
  group: GroupConversation;
  /** Whether this group is currently selected */
  isActive?: boolean;
}

// ============================================================================
// Component
// ============================================================================

export function GroupConversationRow({
  group,
  isActive = false,
}: GroupConversationRowProps): JSX.Element {
  const navigate: GuardedNavigate = useGuardedNavigate();
  const { can } = useGroupPermissions(group);

  const people: readonly AvatarGroupPerson[] = useMemo(
    (): AvatarGroupPerson[] => membersByRank(group).map((m: GroupMemberWithRole): AvatarGroupPerson => ({ username: m.username, name: rosterMemberName(m), online: null })),
    [group],
  );

  // The sidebar row discloses the membership just as the chat header does, so
  // it answers to the same permission. Without this, a role with
  // `viewMemberList` off still saw every group's roster in the sidebar.
  const canSeeMembers: boolean = can('viewMemberList');

  // Handle click
  const handleClick = (): void => {
    void navigate(`/groups/${group.id}`);
  };

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-testid={`group-row-${group.id}`}
        onClick={handleClick}
        // Announced, not only coloured -- see PeerListRow.
        aria-current={isActive ? 'page' : undefined}
        // White belongs on a primary fill, not on the page: see selected-states-do-not-borrow-a-solid-fills-foreground.test.ts.
        className={`${rowClass(isActive)} h-9 py-1`}
      >
        <div className="flex items-center gap-2 w-full">
          {/* A picture, not a button: the row is the button. Its label names the members. */}
          {canSeeMembers && (
            <AvatarGroup people={people} total={people.length} layout="stack" size={20} max={4} surface="surface" presence={false} noun={{ one: 'member', many: 'members' }} availablePx={null} onOpen={null} />
          )}

          {/* Group Name */}
          <span className="flex-1 truncate text-sm font-medium">
            {group.name}
          </span>

          {/* Unread Count Badge */}
          {group.unreadCount > 0 && (
            <Badge className="h-5 min-w-[20px] px-1.5 bg-primary text-primary-foreground text-xs">
              {formatUnreadCount(group.unreadCount)}
            </Badge>
          )}
        </div>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export default GroupConversationRow;
