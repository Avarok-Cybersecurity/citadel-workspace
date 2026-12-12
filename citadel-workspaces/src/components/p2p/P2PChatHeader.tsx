/**
 * P2PChatHeader Component
 *
 * Displays the chat header with peer avatar, name, status, typing indicator, that the chat is
 * end-to-end encrypted, and its three controls (ChatHeaderActions).
 */

import React from 'react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { ChevronLeft, Lock } from 'lucide-react';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { ChatHeaderActions, type ChatHeaderCall } from './ChatHeaderActions';
import { MessagingLayerType } from '@/types/messaging-layer';
import type { PeerPresence } from '@/lib/p2p';
import { PAUSE_COPY } from '@/lib/p2p-pause/pause-copy';
import type { PeerPathReport } from '@/types/ice-servers';
import type { SupervisorPhase } from '@/types/agent-supervisor';
import { ConnectionPathLabel } from './ConnectionPathLabel';

interface P2PChatHeaderProps {
  peerName: string;
  /** Who the picture belongs to: the roster is keyed by username, `peerName` is for reading. */
  peerUsername: string;
  peerPresence: PeerPresence | null;
  peerTyping: boolean;
  isConnected: boolean;
  isRegistered: boolean;
  /** Paused by us: the link is down on purpose, so presence is not the story. */
  paused: boolean;
  /** How messages reach the peer now; shown only while the link is up. */
  connectionRoute: PeerPathReport | null;
  /** What the agent's supervisor says it is doing about the link; shown even while it is down. */
  supervisor: SupervisorPhase | null;
  /** Whether the peer's identity key is verified, and the way to check it; omitted where not wired up. */
  identity?: React.ReactNode;
  onSettingsClick: () => void;
  /** The storage you share with this peer, in the file manager; null until you are registered peers. */
  onOpenFiles: (() => void) | null;
  /** Share this conversation; omitted where sharing is not wired up. */
  onShare?: () => void;
  /** This chat's Calendar, opened from the header; omitted where not wired up. */
  calendar?: ChatPlace;
  /** Omitted where calling is not wired up, so the header stays usable. */
  call?: ChatHeaderCall;
  /** Back to the conversation list, drawn on a phone (where the list is hidden); null where there is none. */
  onBack: (() => void) | null;
}

interface StatusDisplay {
  text: string;
  color?: string;
  textColor: string;
  customColor?: string;
}

export function getStatusDisplay(
  presence: PeerPresence | null,
  connected: boolean,
  registered: boolean
): StatusDisplay | null {
  if (connected) {
    return { text: 'Online', color: 'bg-success', textColor: 'text-success-emphasis' };
  }

  // `registered` used to short-circuit here, and it is true for every peer you
  // can have a conversation with -- by construction, since the conversation
  // exists because the registration does. So every branch below was
  // unreachable: Away, Offline and the user's own custom status were sent by
  // the peer, received, routed and stored, and displayed nowhere. The one
  // surface designed to show presence showed the word "Registered" instead,
  // which is protocol vocabulary, not a state a person is in.
  //
  // Registration now only decides what "we know nothing" looks like: an
  // unregistered peer is genuinely unknown, a registered one with no presence
  // yet is offline.
  // Nothing has said either way: the honest label is the absence of one. "Status unknown" stood
  // here, a line under the name that told nobody anything.
  if (presence === null) return null;
  switch (presence.status) {
    case MessagingLayerType.Online:
      return { text: 'Online', color: 'bg-success', textColor: 'text-success-emphasis' };
    case MessagingLayerType.Away:
      return { text: 'Away', color: 'bg-warning', textColor: 'text-warning-emphasis' };
    case MessagingLayerType.Offline:
      return { text: 'Offline', color: 'bg-muted-foreground', textColor: 'text-muted-foreground' };
    case MessagingLayerType.CustomState:
      return {
        text: presence.customText || 'Custom',
        color: presence.customColor ? undefined : 'bg-primary',
        textColor: 'text-primary-accent',
        customColor: presence.customColor
      };
    default:
      return registered
        ? { text: 'Offline', color: 'bg-muted-foreground', textColor: 'text-muted-foreground' }
        : { text: 'Not connected', color: 'bg-muted-foreground', textColor: 'text-muted-foreground' };
  }
}

export function P2PChatHeader({
  peerName,
  peerUsername,
  peerPresence,
  peerTyping,
  isConnected,
  isRegistered,
  paused,
  connectionRoute,
  supervisor,
  identity,
  onSettingsClick,
  onOpenFiles,
  onShare,
  calendar,
  call,
  onBack,
}: P2PChatHeaderProps): JSX.Element {
  const phone: boolean = useIsMobile();
  const statusDisplay: StatusDisplay | null = paused
    ? { text: PAUSE_COPY.statusLabel, color: 'bg-warning', textColor: 'text-warning-emphasis' }
    : getStatusDisplay(peerPresence, isConnected, isRegistered);

  return (
    // On a phone: one row of avatar, name and a single-line status beside the actions.
    <div className="border-b border-surface/50 p-4 max-md:py-1 max-md:pl-3 max-md:pr-1 bg-background" data-testid="p2p-chat-header" data-while-typing="slim">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3 max-md:gap-2">
          {phone && onBack !== null && (
            <Button variant="ghost" size="icon" onClick={onBack} aria-label="Conversations" title="Back to conversations"
              className="-ml-2 h-[44px] w-[44px] shrink-0 text-muted-foreground hover:text-foreground" data-testid="chat-back">
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
          <MemberAvatar username={peerUsername} name={peerName} className="h-8 w-8" />
          {/* min-w-0, or the `truncate` below can never fire: a flex item
              defaults to min-width:auto, so this div never becomes narrower
              than the name's max-content width and a long peer name renders
              underneath the call and settings buttons. GroupChatHeader has
              carried this exact fix, with a comment, since it was written. */}
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-foreground">{peerName}</h3>
            {/* Wraps on a desktop header, which has the height. On a phone it is one line, the path
                an icon (its words in its tooltip and for assistive tech), clipped rather than wrapped:
                the wrapped column was a third of the screen. */}
            <div className={`flex items-center gap-x-2 gap-y-1 text-xs text-muted-foreground ${phone ? 'flex-nowrap gap-x-1.5 overflow-hidden' : 'flex-wrap'}`}>
              {statusDisplay !== null && (
                <>
                  <div
                    className={`h-2 w-2 shrink-0 rounded-full ${statusDisplay.color || ''}`}
                    style={statusDisplay.customColor ? { backgroundColor: statusDisplay.customColor } : undefined}
                  />
                  <span data-testid="chat-peer-status" className={`${statusDisplay.textColor} ${phone ? 'truncate' : ''}`}>{statusDisplay.text}</span>
                </>
              )}
              {(isConnected || supervisor === 'healing') && !paused && <ConnectionPathLabel route={connectionRoute} supervisor={supervisor} compact={phone} />}
              {identity}
              {/* Permanently mounted so the region pre-exists its text; a live
                  region created together with its content is announced
                  inconsistently or not at all. The pulse was purely visual. */}
              <span role="status" aria-live="polite" className="ml-2 text-primary-accent">
                {peerTyping ? <span className="animate-pulse">typing...</span> : null}
              </span>
            </div>
          </div>
          {/* Said where the conversation is named. A phone keeps the room for the name: the line under
              the message box says who can read it at every width (peer-transport.ts). */}
          {!phone && (
            <span className="inline-flex h-[24px] shrink-0 items-center gap-[6px] rounded-full bg-foreground/10 px-[10px] text-xs text-muted-foreground" data-testid="chat-encrypted-chip">
              <Lock className="h-[12px] w-[12px]" aria-hidden="true" />End-to-end encrypted
            </span>
          )}
        </div>
        <ChatHeaderActions peerName={peerName} onSettingsClick={onSettingsClick} onOpenFiles={onOpenFiles} onShare={onShare} calendar={calendar} call={call} />
      </div>
    </div>
  );
}
