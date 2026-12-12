/**
 * CONVERSATIONS: every conversation not already carried by a member row above (use-member-dedupe.ts)
 * -- direct chats with people who are not members of the selected node, and groups, by recency --
 * then your contacts who are not members and have never been messaged, so they stay reachable from
 * any node.
 *
 * "No conversations yet" says what it says only when the account has no direct chat and no group at
 * all; a chat carried by a member row above is a conversation.
 */
import { Plus } from 'lucide-react';
import { SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuItem } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { GroupConversationRow } from './GroupConversationRow';
import { PausablePeerRow } from './PausablePeerRow';
import { SECTION, SectionHeading } from './SectionHeading';
import { ACTIONS_ICON, HEADING_CONTROL } from './sidebar-row-layout';
import type { ActiveConversation } from './active-conversation';
import type { ConversationRow } from './use-member-dedupe';

interface ConversationsSectionProps {
  rows: readonly ConversationRow[];
  /** The account has no direct chat and no group anywhere, and the list has been read. */
  noneAtAll: boolean;
  active: ActiveConversation;
  onOpenPeer: (cid: bigint, username: string) => void;
  onNewGroup: () => void;
}

export function ConversationsSection({ rows, noneAtAll, active, onOpenPeer, onNewGroup }: ConversationsSectionProps): JSX.Element {
  return (
    <SidebarGroup className={SECTION}>
      <SectionHeading title="Conversations">
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label="New group chat" data-testid="new-group-chat-button" className={HEADING_CONTROL} onClick={onNewGroup}>
              <Plus className={ACTIONS_ICON} aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent><p>New group chat</p></TooltipContent>
        </Tooltip>
      </SectionHeading>
      <SidebarGroupContent>
        <SidebarMenu className="gap-[2px]">
          {rows.map((row: ConversationRow) => (row.kind === 'group'
            ? <GroupConversationRow key={`group:${row.group.id}`} group={row.group} isActive={row.group.id === active.groupId} />
            : <PausablePeerRow key={`peer:${row.peer.cid.toString()}`} {...row.peer} cid={row.peer.cid.toString()} isActive={row.peer.cid.toString() === active.peerCid} onClick={() => onOpenPeer(row.peer.cid, row.peer.username)} />))}
          {noneAtAll && (
            <SidebarMenuItem className="px-[10px] py-[6px] text-sm text-muted-foreground" data-testid="no-conversations-yet">
              No conversations yet. Tap a member to start one.
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
