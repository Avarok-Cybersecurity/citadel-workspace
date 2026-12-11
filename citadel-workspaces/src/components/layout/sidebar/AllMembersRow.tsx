/**
 * One person in the "all members" dialog: who they are, their role, and what can be done to them.
 *
 * It is the sidebar's member row for everyone the sidebar's five do not show, so it carries what that
 * row carries: the presence dot and its words for a contact, the unread count, and the same
 * `data-peer-cid` / `data-peer-username` / `data-contact` a helper finds a person by.
 *
 * The identity block takes the room that is left (`min-w-0`, long text breaks) and the badge and the
 * menu keep their size (`shrink-0`); with neither, a long email or username pushed the role badge and
 * the actions menu into each other or off the row.
 */
import { useState, type MouseEvent } from 'react';
import { MoreVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { Badge } from '@/components/ui/badge';
import { formatUnreadCount } from '@/lib/format-unread';
import { OwnScratchpadHint } from '@/components/scratchpad/OwnScratchpadHint';
import { MemberRoleBadge } from '@/components/shared/MemberRoleBadge';
import { blocksForMember, accessFromLabel } from '@/lib/member-access';
import { usePeerPause, type PeerPauseBinding } from '@/components/p2p/hooks/use-peer-pause';
import { MemberActionItems } from './MemberActionItems';
import type { MemberActionBlocks } from './member-actions-gate';
import type { MemberRow } from './use-member-dedupe';
import { PeerPresenceDot, PresenceWords, presenceWords, type PeerPresence } from './PeerPresenceDot';

interface AllMembersRowProps {
  /** The planner's row for them: the same one the sidebar draws, so the two cannot disagree. */
  row: MemberRow;
  /** The reader: nothing to do to yourself, so no menu. */
  currentUsername: string | undefined;
  blocks: MemberActionBlocks;
  nameOfLevel: (levelId: string) => string;
  onManagePermissions: () => void;
  onEditMember: () => void;
  onRemoveMember: () => void;
  /** Opens the chat with this member; on your own row, your scratchpad. */
  onOpenChat: (() => void) | null;
  /** Opens the storage you share with this member; null for yourself. */
  onOpenFiles: (() => void) | null;
}

/** A contact's presence reads their pause record, as the sidebar row's does: paused outranks it. */
export function AllMembersRow(props: AllMembersRowProps): JSX.Element {
  return props.row.contact !== undefined && props.row.cid !== undefined
    ? <PausableAllMembersRow {...props} cid={props.row.cid} />
    : <AllMembersRowView {...props} paused={false} />;
}

function PausableAllMembersRow(props: AllMembersRowProps & { readonly cid: bigint }): JSX.Element {
  const binding: PeerPauseBinding = usePeerPause(props.cid);
  return <AllMembersRowView {...props} paused={binding.status === 'paused'} />;
}

function AllMembersRowView({ row, currentUsername, blocks, nameOfLevel, onManagePermissions, onEditMember, onRemoveMember, onOpenChat, onOpenFiles, paused }: AllMembersRowProps & { readonly paused: boolean }): JSX.Element {
  const { member, contact, unread } = row;
  const hasMenu: boolean = currentUsername !== member.username;
  const name: string = member.displayName || member.username;
  const presence: PeerPresence | null = contact === undefined ? null : { isOnline: contact.isOnline, isConnected: contact.isConnected, connectionPath: contact.connectionPath, paused };
  // Right-click opens the same menu as the ⋯ button.
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      className="flex items-center gap-2 p-3 rounded-lg hover:bg-card transition-colors" data-testid={`all-members-row-${member.username}`}
      onContextMenu={hasMenu ? (e: MouseEvent): void => { e.preventDefault(); setMenuOpen(true); } : undefined}
    >
      {/* A real button beside the menu, not around it: a member opens their chat here as in the
          sidebar list, and the menu's own button is never nested inside another. */}
      <button
        type="button"
        onClick={onOpenChat ?? undefined}
        disabled={onOpenChat === null}
        // The label replaces the button's text for a screen reader, so it says the presence too.
        aria-label={onOpenChat === null ? undefined : hasMenu ? [`Message ${name}`, presence === null ? null : presenceWords(presence)].filter(Boolean).join(', ') : 'Open your scratchpad'}
        data-testid={`all-members-open-${member.username}`}
        data-peer-cid={row.cid?.toString()}
        data-peer-username={row.cid === undefined ? undefined : member.username}
        data-contact={contact !== undefined ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      >
      <div className="relative shrink-0">
        <MemberAvatar username={member.username} name={name} className="h-8 w-8" />
        {presence !== null && <PeerPresenceDot {...presence} announce={false} />}
      </div>
      <div className="min-w-0 flex-1 break-words">
        <p className="text-foreground font-medium">{name}</p>
        {presence !== null && <PresenceWords {...presence} />}
        {member.accessVia !== undefined && <p className="text-xs text-muted-foreground" data-testid="member-access-via">{accessFromLabel(nameOfLevel(member.accessVia))}</p>}
        {member.username && <p className="text-sm text-muted-foreground">@{member.username}</p>}
        {!hasMenu && <OwnScratchpadHint />}
        {member.title && <p className="text-xs text-foreground/80" data-testid="member-title">{member.title}</p>}
        {member.email && <p className="text-xs text-muted-foreground" data-testid="member-email">{member.email}</p>}
      </div>
      {unread > 0 && (
        <Badge className="h-5 min-w-[20px] shrink-0 px-1.5 bg-primary text-primary-foreground" data-testid={`all-members-unread-${member.username}`}>
          {formatUnreadCount(unread)}
          <span className="sr-only"> unread messages</span>
        </Badge>
      )}
      </button>
      <MemberRoleBadge holder={member} className="text-xs" />
      {hasMenu && (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Actions for ${member.username}`}><MoreVertical className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <MemberActionItems
              blocks={blocksForMember(blocks, member.accessVia === undefined ? null : nameOfLevel(member.accessVia))}
              onOpenFiles={onOpenFiles}
              onManagePermissions={onManagePermissions}
              onEditMember={onEditMember}
              onRemoveMember={onRemoveMember}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
