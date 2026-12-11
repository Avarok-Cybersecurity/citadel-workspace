/**
 * PeerListRow Component
 *
 * Reusable row for displaying a P2P peer with avatar, status indicator,
 * and optional unread badge.
 */

import {
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { rowClass } from "./selected-row";
import { PeerPresenceDot } from "./PeerPresenceDot";
import type { P2pPathReport } from 'citadel-workspace-client-ts';
import { PAUSE_COPY } from "@/lib/p2p-pause/pause-copy";
import { PeerRowPauseMenu, type PeerRowPause } from "./PeerRowPauseMenu";
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { formatUnreadCount } from '@/lib/format-unread';
import { cn } from '@/lib/utils';
import { AVATAR_BOX, AVATAR_TEXT, ROOM_FOR_ACTIONS, ROW_GAP, ROW_HEIGHT, UNREAD_BADGE } from './sidebar-row-layout';

interface PeerListRowProps {
  cid: string;
  /** The key: test id and every caller address the row by username. */
  username: string;
  /** What the row shows. */
  displayName: string;
  /**
   * True, false, or null when no poll has landed yet. Null is a real answer
   * here: this row used to write "Offline" beside every peer until the first
   * poll returned, which is an assertion about somebody who may be right there.
   */
  isOnline: boolean | null;
  /** True, false, or null when the check did not answer in time. */
  isConnected: boolean | null;
  /** How the connection travels, as the agent reported it; null when it has not. */
  connectionPath: P2pPathReport | null;
  unreadCount?: number;
  /** They are your contact (a chat can outlive that): what the P2P helpers ask of a row. */
  isContact: boolean;
  /** Whether this is the conversation currently on screen. See active-conversation. */
  isActive?: boolean;
  onClick: () => void;
  /** Omitted where pausing is not wired up; the row then has no menu. */
  pause?: PeerRowPause;
}

export function PeerListRow({
  cid,
  username,
  displayName,
  isOnline,
  isConnected,
  connectionPath,
  unreadCount,
  isContact,
  isActive = false,
  onClick,
  pause,
}: PeerListRowProps): JSX.Element {
  const paused: boolean = pause?.status === 'paused';

  return (
    <SidebarMenuItem key={cid}>
      <SidebarMenuButton
        onClick={onClick}
        data-peer-cid={cid}
        // Addressable by the name the caller knows. The P2P helpers verify a
        // connection by looking for the peer under a section headed "CONNECTED
        // PEERS" -- a heading this app deliberately stopped using when the
        // members list was given one noun, so the check could not pass and
        // reported every connection as having failed.
        data-testid={`peer-row-${username}`}
        // What the P2P helpers find a person by, here and on a member row (MemberRow.tsx).
        data-peer-username={username}
        data-contact={isContact ? 'true' : undefined}
        // Announced, not only coloured. The status dot beside it already
        // carries a text equivalent for exactly this reason; a highlight that
        // exists only as a background is invisible to a screen reader and to
        // anyone who cannot separate these two purples.
        aria-current={isActive ? 'page' : undefined}
        className={cn(rowClass(isActive), ROW_HEIGHT, pause && ROOM_FOR_ACTIONS)}
      >
        <div className={cn('flex w-full items-center', ROW_GAP)}>
          {/* Avatar with status indicator */}
          <div className={cn('relative', AVATAR_BOX)}>
            <MemberAvatar username={username} name={displayName} className={cn(AVATAR_BOX, AVATAR_TEXT)} />
            <PeerPresenceDot isOnline={isOnline} isConnected={isConnected} connectionPath={connectionPath} paused={paused} announce />
          </div>
          <span className="min-w-0 flex-1 truncate" data-testid="peer-name">{displayName}</span>
          {/* Visible word too: the grey dot alone reads as "offline". */}
          {paused && <span aria-hidden="true" className="shrink-0 text-xs text-muted-foreground">{PAUSE_COPY.statusLabel}</span>}
          {/* Unread count badge */}
          {unreadCount !== undefined && unreadCount > 0 && (
            <Badge className={UNREAD_BADGE}>
              {formatUnreadCount(unreadCount)}
              <span className="sr-only"> unread messages</span>
            </Badge>
          )}
        </div>
      </SidebarMenuButton>
      {pause && <PeerRowPauseMenu displayName={displayName} pause={pause} />}
    </SidebarMenuItem>
  );
}
