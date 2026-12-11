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
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuItem } from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { GroupConversationRow } from './GroupConversationRow';
import { PausablePeerRow } from './PausablePeerRow';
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
    <SidebarGroup className="flex-shrink-0 min-h-[2rem] mb-4">
      <div className="flex items-center justify-between px-3">
        <SidebarGroupLabel className="text-primary-accent font-semibold text-xs px-0">Conversations</SidebarGroupLabel>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="sm" aria-label="New group chat" data-testid="new-group-chat-button" className="tap-target h-6 w-6 p-0 text-primary-accent hover:text-primary-foreground hover:bg-primary" onClick={onNewGroup}>
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent><p>New group chat</p></TooltipContent>
        </Tooltip>
      </div>
      <SidebarGroupContent>
        <SidebarMenu>
          {rows.map((row: ConversationRow) => (row.kind === 'group'
            ? <GroupConversationRow key={`group:${row.group.id}`} group={row.group} isActive={row.group.id === active.groupId} />
            : <PausablePeerRow key={`peer:${row.peer.cid.toString()}`} {...row.peer} cid={row.peer.cid.toString()} isActive={row.peer.cid.toString() === active.peerCid} onClick={() => onOpenPeer(row.peer.cid, row.peer.username)} />))}
          {noneAtAll && (
            <SidebarMenuItem className="px-3 py-2 text-sm text-muted-foreground" data-testid="no-conversations-yet">
              No conversations yet. Tap a member to start one.
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
