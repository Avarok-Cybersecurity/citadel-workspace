/**
 * One member of the selected node, carrying their chat (owner-approved design, revision 2): the
 * presence dot when they are your contact, the unread badge, the selected highlight while their chat
 * is on screen, and one ⋮ menu holding the member actions and, for a contact, Pause/Resume.
 *
 * One thin line (ROW_HEIGHT), read in DOM order with no aria-label override: "Ada Lovelace, Connected,
 * 3 unread messages, Admin". That your own row is your scratchpad is an icon (OwnScratchpadMark).
 * Where somebody's access comes from is not in the row (owner, 2026-12): it is the same workspace for
 * everyone, and the menu and the full member list say it. The ⋮ is always drawn, never on hover only.
 */
import { useState, type MouseEvent } from 'react';
import { MoreVertical } from 'lucide-react';
import { SidebarMenuItem, SidebarMenuButton } from '@/components/ui/sidebar';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { RoleIcon, RoleName } from '@/components/shared/RoleIcon';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { OWN_SCRATCHPAD } from '@/components/scratchpad/OwnScratchpadHint';
import { OwnScratchpadMark } from '@/components/scratchpad/OwnScratchpadMark';
import { usePeerPause, type PeerPauseBinding } from '@/components/p2p/hooks/use-peer-pause';
import { accessFromLabel, blocksForMember } from '@/lib/member-access';
import { formatUnreadCount } from '@/lib/format-unread';
import { PAUSE_COPY } from '@/lib/p2p-pause/pause-copy';
import { cn } from '@/lib/utils';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { MemberActionItems } from './MemberActionItems';
import type { MemberActionBlocks } from './member-actions-gate';
import type { MemberRow } from './use-member-dedupe';
import type { PeerRowPause } from './PeerRowPauseMenu';
import { PeerPresenceDot, PresenceWords } from './PeerPresenceDot';
import { rowClass } from './selected-row';
import { ACTIONS_BOX, ACTIONS_ICON, ACTIONS_PLACE, AVATAR_BOX, AVATAR_TEXT, QUIET_CONTROL, ROOM_FOR_ACTIONS, ROW_GAP, ROW_HEIGHT, TRAILING, UNREAD_BADGE } from './sidebar-row-layout';

export interface MemberListRowProps {
  readonly row: MemberRow;
  readonly isActive: boolean;
  readonly blocks: MemberActionBlocks;
  readonly via: string | null;
  readonly openChat: (() => void) | null;
  readonly openFiles: (() => void) | null;
  readonly onEditMember: (member: WorkspaceMember) => void;
  readonly onRemoveMember: (member: WorkspaceMember) => void;
  readonly onManagePermissions: (member: WorkspaceMember) => void;
}

/** A contact's row is bound to their pause record, which the dot and the menu both read. */
export function MemberListRow(props: MemberListRowProps): JSX.Element {
  return props.row.contact !== undefined && props.row.cid !== undefined
    ? <PausableMemberRow {...props} cid={props.row.cid} />
    : <MemberRowView {...props} pause={undefined} />;
}

function PausableMemberRow(props: MemberListRowProps & { readonly cid: bigint }): JSX.Element {
  const binding: PeerPauseBinding = usePeerPause(props.cid);
  return <MemberRowView {...props} pause={{ status: binding.status, busy: binding.busy, onPause: binding.pause, onResume: binding.resume }} />;
}

function MemberRowView({ row, isActive, blocks, via, openChat, openFiles, onEditMember, onRemoveMember, onManagePermissions, pause }: MemberListRowProps & { readonly pause: PeerRowPause | undefined }): JSX.Element {
  const { member, contact, unread, isSelf } = row;
  const name: string = member.displayName || member.username;
  const paused: boolean = pause?.status === 'paused';
  // The scratchpad icon is under the pointer: the row's one tooltip then says only that.
  const [onScratchpad, setOnScratchpad] = useState<boolean>(false);
  // Right-click on a row opens the same menu as its ⋮ button: one menu, two ways in.
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [tipOpen, setTipOpen] = useState<boolean>(false);
  return (
    <SidebarMenuItem className="animate-fade-in">
      <div className="min-w-0" onContextMenu={isSelf ? undefined : (e: MouseEvent): void => { e.preventDefault(); setMenuOpen(true); }}>
        {/* Never over the open menu: Radix gives Escape to the layer opened last, so a tooltip shown after the
            menu (the pointer onto the row) took it and the menu stayed open (UI run 48965614712). */}
        <Tooltip open={tipOpen && !menuOpen} onOpenChange={setTipOpen}>
          <TooltipTrigger asChild>
            <SidebarMenuButton
              className={cn(rowClass(isActive), ROW_HEIGHT, ROOM_FOR_ACTIONS, 'min-w-0')}
              onClick={openChat ?? undefined}
              aria-current={isActive ? 'page' : undefined}
              data-testid={`member-row-${member.username}`}
              data-peer-cid={row.cid?.toString()}
              data-peer-username={row.cid === undefined ? undefined : member.username}
              data-contact={contact !== undefined ? 'true' : undefined}
            >
              {/* min-w-0 down the chain so the NAME gives way; see a-role-badge-is-never-clipped. */}
              <div className={cn('flex min-w-0 flex-1 items-center', ROW_GAP)}>
                <div className={cn('relative', AVATAR_BOX)}>
                  <MemberAvatar username={member.username} name={name} className={cn(AVATAR_BOX, AVATAR_TEXT)} />
                  {contact !== undefined && <PeerPresenceDot isOnline={contact.isOnline} isConnected={contact.isConnected} connectionPath={contact.connectionPath} paused={paused} announce={false} />}
                </div>
                <span className="min-w-0 flex-1 truncate" data-testid="member-name">{name}</span>
                {contact !== undefined && <PresenceWords isOnline={contact.isOnline} isConnected={contact.isConnected} connectionPath={contact.connectionPath} paused={paused} />}
                <span className={TRAILING}>
                  {paused && <span aria-hidden="true" className="shrink-0 text-xs text-muted-foreground">{PAUSE_COPY.statusLabel}</span>}
                  {unread > 0 && (
                    <Badge className={UNREAD_BADGE} data-testid={`member-unread-${member.username}`}>
                      {formatUnreadCount(unread)}
                      <span className="sr-only"> unread messages</span>
                    </Badge>
                  )}
                  <RoleIcon holder={member} marksOnly />
                </span>
              </div>
              {/* In the column of the other rows' ⋮: your own row has no menu. */}
              {isSelf && <span className={cn(ACTIONS_BOX, ACTIONS_PLACE, 'inline-flex items-center justify-center')} data-testid="member-actions-slot"><OwnScratchpadMark onPoint={setOnScratchpad} /></span>}
            </SidebarMenuButton>
          </TooltipTrigger>
          {/* To the side, never above: a card on top of its row lies across the rows above it, and
              the pointer then cannot reach them (see check-chat-polish-geometry). */}
          <TooltipContent side="right" align="center" sideOffset={8}>
            {onScratchpad ? <p>{OWN_SCRATCHPAD}</p> : (
              <>
                <p>{name} · <RoleName holder={member} /></p>
                {isSelf && <p className="text-xs">{OWN_SCRATCHPAD}</p>}
                {member.username && <p className="text-xs text-muted-foreground">@{member.username}</p>}
                {member.title && <p className="text-xs">{member.title}</p>}
                {member.email && <p className="text-xs text-muted-foreground">{member.email}</p>}
              </>
            )}
          </TooltipContent>
        </Tooltip>
        {!isSelf && (
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn(QUIET_CONTROL, ACTIONS_BOX, ACTIONS_PLACE)} aria-label={`Actions for ${name}`} data-testid={`member-menu-${member.username}`}>
                <MoreVertical className={ACTIONS_ICON} aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <MemberActionItems
                // Where Remove is yours to use, its blocked note already says it (inheritedRemoveReason): once is enough.
                accessFrom={via === null || blocks.remove === null ? undefined : accessFromLabel(via)}
                blocks={blocksForMember(blocks, via)}
                onOpenFiles={openFiles}
                pause={pause === undefined ? undefined : { displayName: name, binding: pause }}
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
}
