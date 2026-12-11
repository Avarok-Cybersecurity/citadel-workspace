/**
 * The member rows the sidebar shows (use-member-dedupe.ts decides which, and in what order), and
 * "View all" for the rest.
 */
import { Users } from 'lucide-react';
import { SidebarMenuItem, SidebarMenuButton } from '@/components/ui/sidebar';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { MemberActionBlocks } from './member-actions-gate';
import type { MemberRow } from './use-member-dedupe';
import { cn } from '@/lib/utils';
import { MemberListRow } from './MemberListRow';
import { rowClass } from './selected-row';
import { ROW_HEIGHT } from './sidebar-row-layout';

interface MemberListItemsProps {
  /** The rows to draw, in order. */
  rows: readonly MemberRow[];
  /** How many members there are in all; more than `rows` offers "View all". */
  total: number;
  /** The peer whose chat is on screen, by CID; see active-conversation. */
  activePeerCid: string | null;
  /** What the server will refuse you, from `useMemberActionBlocks`. */
  blocks: MemberActionBlocks;
  /** Names a member's `accessVia` level; see hooks/use-level-name. */
  nameOfLevel: (levelId: string) => string;
  /** Opens the chat with this member, connected or not; on your own row, your scratchpad. */
  openChatWith: (member: WorkspaceMember) => (() => void) | null;
  /** Opens the storage you share with this member; null on your own row. */
  openFilesOf: (member: WorkspaceMember) => (() => void) | null;
  onEditMember: (member: WorkspaceMember) => void;
  onRemoveMember: (member: WorkspaceMember) => void;
  onManagePermissions: (member: WorkspaceMember) => void;
  onShowAllMembers: () => void;
}

export function MemberListItems({
  rows, total, activePeerCid, blocks, nameOfLevel, openChatWith, openFilesOf, onEditMember, onRemoveMember, onManagePermissions, onShowAllMembers,
}: MemberListItemsProps): JSX.Element {
  return (
    <>
      {rows.map((row: MemberRow) => (
        <MemberListRow
          key={row.member.id}
          row={row}
          isActive={row.cid !== undefined && row.cid.toString() === activePeerCid}
          blocks={blocks}
          via={row.member.accessVia === undefined ? null : nameOfLevel(row.member.accessVia)}
          openChat={openChatWith(row.member)}
          openFiles={openFilesOf(row.member)}
          onEditMember={onEditMember}
          onRemoveMember={onRemoveMember}
          onManagePermissions={onManagePermissions}
        />
      ))}
      {total > rows.length && (
        <SidebarMenuItem>
          <SidebarMenuButton onClick={onShowAllMembers} data-testid="members-view-all" className={cn(rowClass(false), ROW_HEIGHT, 'font-medium text-primary-accent hover:text-primary-accent [&>svg]:text-primary-accent')}>
            <Users className="!size-[18px]" aria-hidden="true" />View all {total} members
          </SidebarMenuButton>
        </SidebarMenuItem>
      )}
    </>
  );
}
