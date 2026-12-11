/**
 * A group conversation in the sidebar: its picture, its name and its unread count, on the same edges
 * as the people around it (sidebar-row-layout.ts).
 */

import { useGroupPermissions } from '@/hooks/use-group-permissions';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import { SidebarMenuItem, SidebarMenuButton } from '@/components/ui/sidebar';
import { rowClass } from './selected-row';
import { Badge } from '@/components/ui/badge';
import type { GroupConversation } from '@/types/group';
import { formatUnreadCount } from '@/lib/format-unread';
import { cn } from '@/lib/utils';
import { GroupAvatar } from './GroupAvatar';
import { ROOM_FOR_ACTIONS, ROW_GAP, ROW_HEIGHT, UNREAD_BADGE } from './sidebar-row-layout';

interface GroupConversationRowProps {
  group: GroupConversation;
  /** Whether this group is currently selected */
  isActive?: boolean;
}

export function GroupConversationRow({
  group,
  isActive = false,
}: GroupConversationRowProps): JSX.Element {
  const navigate: GuardedNavigate = useGuardedNavigate();
  const { can } = useGroupPermissions(group);

  // The sidebar row discloses the membership just as the chat header does, so
  // it answers to the same permission. Without this, a role with
  // `viewMemberList` off still saw every group's roster in the sidebar.
  const memberCount: number | null = can('viewMemberList') ? group.members.length : null;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-testid={`group-row-${group.id}`}
        onClick={(): void => void navigate(`/groups/${group.id}`)}
        // Announced, not only coloured -- see PeerListRow.
        aria-current={isActive ? 'page' : undefined}
        // White belongs on a primary fill, not on the page: see selected-states-do-not-borrow-a-solid-fills-foreground.test.ts.
        // No ⋮ here, but its room is kept, so the unread counts stay in one column.
        className={cn(rowClass(isActive), ROW_HEIGHT, ROOM_FOR_ACTIONS)}
      >
        <div className={cn('flex w-full items-center', ROW_GAP)}>
          <GroupAvatar memberCount={memberCount} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="group-name">{group.name}</span>
          {group.unreadCount > 0 && (
            <Badge className={UNREAD_BADGE}>
              {formatUnreadCount(group.unreadCount)}
            </Badge>
          )}
        </div>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export default GroupConversationRow;
