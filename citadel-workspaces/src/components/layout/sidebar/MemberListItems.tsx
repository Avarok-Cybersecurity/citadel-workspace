/**
 * MemberListItems Component
 *
 * Renders individual workspace member items in the sidebar with tooltips,
 * role icons, and dropdown menus for member management.
 */

import { useState, type MouseEvent } from "react";
import { MoreVertical, Users } from "lucide-react";
import {
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { RoleIcon, RoleName } from '@/components/shared/RoleIcon';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { OwnScratchpadHint } from '@/components/scratchpad/OwnScratchpadHint';
import { MemberActionItems } from './MemberActionItems';
import type { MemberActionBlocks } from './member-actions-gate';
import { blocksForMember } from '@/lib/member-access';
import { formatUnreadCount } from '@/lib/format-unread';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { WorkspaceMember } from '@/types/workspace-entities';

export const MEMBERS_TO_SHOW: number = 5;

interface MemberListItemsProps {
  members: WorkspaceMember[];
  /** What the server will refuse you, from `useMemberActionBlocks`. */
  blocks: MemberActionBlocks;
  /** Names a member's `accessVia` level; see hooks/use-level-name. */
  nameOfLevel: (levelId: string) => string;
  /** Opens the chat with this member, connected or not; on your own row, your scratchpad. */
  openChatWith: (member: WorkspaceMember) => (() => void) | null;
  /** Opens the storage you share with this member; null on your own row. */
  openFilesOf: (member: WorkspaceMember) => (() => void) | null;
  currentUsername?: string;
  onEditMember: (member: WorkspaceMember) => void;
  onRemoveMember: (member: WorkspaceMember) => void;
  onManagePermissions: (member: WorkspaceMember) => void;
  onShowAllMembers: () => void;
  /** Rows as thin as Conversations' (one line, the access level beside the name), once someone moved there (use-member-dedupe.ts). */
  compact: boolean;
  /** The unread count of a member whose chat is listed here rather than under Conversations. */
  unreadOf: (username: string) => number | undefined;
}

export function MemberListItems({
  members,
  blocks,
  nameOfLevel,
  openChatWith,
  openFilesOf,
  currentUsername,
  onEditMember,
  onRemoveMember,
  onManagePermissions,
  onShowAllMembers,
  compact,
  unreadOf,
}: MemberListItemsProps): JSX.Element {
  // Right-click on a row opens the same menu as its ⋯ button: one menu, two ways in.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  return (
    <>
      {members.slice(0, MEMBERS_TO_SHOW).map((member) => {
        const via: string | null = member.accessVia === undefined ? null : nameOfLevel(member.accessVia);
        const openChat: (() => void) | null = openChatWith(member);
        const hasMenu: boolean = currentUsername !== member.username;
        const unread: number | undefined = unreadOf(member.username);
        return (
        // animate-fade-in moves onto the items: the wrapper that carried it was
        // a <div> rendered directly inside <SidebarMenu>, which is a <ul>. That
        // put a non-<li> in the list and left every <li> below it without a list
        // parent.
        <SidebarMenuItem key={member.id} className="animate-fade-in">
          <div
            className="flex items-center w-full min-w-0 group"
            onContextMenu={hasMenu ? (e: MouseEvent): void => { e.preventDefault(); setMenuFor(member.id); } : undefined}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <SidebarMenuButton
                  className={cn('text-foreground hover:bg-primary-accent/15 hover:text-foreground transition-colors min-w-0 flex-1', compact && 'h-8 py-1 [@media(pointer:coarse)]:h-auto [@media(pointer:coarse)]:min-h-[44px]')}
                  onClick={openChat ?? undefined}
                  data-testid={`member-row-${member.username}`}
                >
                  {/* min-w-0 down the chain so the NAME gives way; see a-role-badge-is-never-clipped. */}
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <MemberAvatar username={member.username} name={member.displayName || member.username} />
                    <span className={cn('flex min-w-0 flex-1', compact ? 'items-baseline gap-1.5' : 'flex-col')}>
                      <span className={cn('min-w-0 truncate', compact && 'shrink text-sm')}>{member.displayName || member.username}</span>
                      {via !== null && <span className="min-w-0 truncate text-xs text-muted-foreground" data-testid="member-access-via">via {via}</span>}
                      {!hasMenu && !compact && <OwnScratchpadHint />}
                    </span>
                    {unread !== undefined && unread > 0 && (
                      <Badge className="h-5 min-w-[20px] shrink-0 px-1.5 bg-primary text-primary-foreground" data-testid={`member-unread-${member.username}`}>
                        {formatUnreadCount(unread)}
                        <span className="sr-only"> unread messages</span>
                      </Badge>
                    )}
                    <RoleIcon holder={member} />
                  </div>
                </SidebarMenuButton>
              </TooltipTrigger>
              {/* To the side, never above: a card on top of its row lies across the rows
                  above it, and the pointer then cannot reach them (see
                  check-chat-polish-geometry). */}
              <TooltipContent side="right" align="center" sideOffset={8}>
                <p>{member.displayName || member.username} · <RoleName holder={member} /></p>
                {member.username && <p className="text-xs text-muted-foreground">@{member.username}</p>}
                {member.title && <p className="text-xs">{member.title}</p>}
                {member.email && <p className="text-xs text-muted-foreground">{member.email}</p>}
              </TooltipContent>
            </Tooltip>
            {/* The slot is kept on your own row too: without it every OTHER row's
                role icon sat 24px further left, so the column read as ragged. */}
            {!hasMenu ? (
              <span className="tap-target h-6 w-6 shrink-0" aria-hidden="true" data-testid="member-actions-slot" />
            ) : (
              <DropdownMenu open={menuFor === member.id} onOpenChange={(open: boolean) => setMenuFor(open ? member.id : null)}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="tap-target h-6 w-6 shrink-0 reveal-on-hover"
                    aria-label={`Actions for ${member.displayName || member.username}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MoreVertical className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <MemberActionItems
                    blocks={blocksForMember(blocks, via)}
                    onOpenFiles={openFilesOf(member)}
                    onManagePermissions={() => onManagePermissions(member)}
                    onEditMember={() => onEditMember(member)}
                    onRemoveMember={() => onRemoveMember(member)}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </SidebarMenuItem>
        );
      })}
      {members.length > MEMBERS_TO_SHOW && (
        <SidebarMenuItem>
          <SidebarMenuButton onClick={onShowAllMembers} data-testid="members-view-all" className="text-primary-accent hover:bg-primary-accent/15 hover:text-foreground transition-colors">
            <Users className="h-4 w-4 mr-2" />View all {members.length} members
          </SidebarMenuButton>
        </SidebarMenuItem>
      )}
    </>
  );
}
