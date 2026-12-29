/**
 * P2PChatHeader Component
 *
 * The peer's avatar and name, the status line under it (presence, route, the one security chip,
 * the typing pill: ChatStatusLine) and the three controls (ChatHeaderActions). On a phone the name
 * and status are one button that opens the chat's details.
 */

import { useState } from 'react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { ChevronLeft } from 'lucide-react';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { ChatHeaderActions, type ChatHeaderCall } from './ChatHeaderActions';
import type { PeerPresence } from '@/lib/p2p';
import type { PeerPathReport } from '@/types/ice-servers';
import type { SupervisorPhase } from '@/types/agent-supervisor';
import { useDeviceOnline } from '@/lib/device-online';
import { statusLineOf, type StatusDisplay } from '@/lib/chat-header/status-display';
import { chosenRouteLabel, headerPathLabel, withVolunteer, type ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { rosterPeerName } from '@/lib/roster-peer-name';
import { useIdentityScreens, type IdentityScreens, type PeerIdentityInput } from './peer-identity/use-identity-screens';
import { ChatStatusLine } from './status-line/ChatStatusLine';
import { ChatDetailsSheet } from './status-line/ChatDetailsSheet';
import { CallHeaderStrip } from '@/components/call/CallHeaderStrip';
import { ChosenRouteLine } from '@/components/network-path/ChosenRouteLine';
import type { ChosenRouteView } from '@/components/network-path/use-chosen-route';
import type { CallState } from '@/lib/call/call-state';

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
  /** The route the person chose for this chat, or for its call while there is one; null under automatic. */
  chosenRoute?: ChosenRouteView | null;
  /** The peer's identity key and the way to accept a new one; omitted where not wired up (the chip then says only "encrypted"). */
  identity?: PeerIdentityInput;
  onSettingsClick: () => void;
  /** The storage you share with this peer, in the file manager; null until you are registered peers. */
  onOpenFiles: (() => void) | null;
  /** Share this conversation; omitted where sharing is not wired up. */
  onShare?: () => void;
  /** This chat's Calendar, opened from the header; omitted where not wired up. */
  calendar?: ChatPlace;
  /** Omitted where calling is not wired up, so the header stays usable. */
  call?: ChatHeaderCall;
  /** Opens the network path dialog from the route chip (or, on a phone, the details sheet); omitted where not wired up. */
  onOpenPath?: () => void;
  /** Back to the conversation list, drawn on a phone (where the list is hidden); null where there is none. */
  onBack: (() => void) | null;
  /** The call this conversation owns, or null: while there is one, the header is the call (CallHeaderStrip). */
  liveCall?: CallState | null;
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
  chosenRoute = null,
  identity,
  onSettingsClick,
  onOpenFiles,
  onShare,
  calendar,
  call,
  onOpenPath,
  onBack,
  liveCall = null,
}: P2PChatHeaderProps): JSX.Element {
  const phone: boolean = useIsMobile();
  const online: boolean = useDeviceOnline();
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);
  const ids: IdentityScreens = useIdentityScreens(peerName, identity ?? null);
  const status: StatusDisplay | null = statusLineOf({ paused, deviceOnline: online, presence: peerPresence, connected: isConnected, registered: isRegistered });
  // Always a chip: the network path dialog is reachable whatever the link is doing (headerPathLabel).
  const path: ChatPathLabel = withVolunteer(headerPathLabel({ paused, connected: online && isConnected }, connectionRoute, supervisor), connectionRoute, rosterPeerName);
  const chosenPath: ChatPathLabel = chosenRouteLabel(path, chosenRoute?.route ?? null);
  const line: JSX.Element = (
    <ChatStatusLine status={status} path={chosenPath} kind={ids.kind} openIdentity={ids.open} identityHint={ids.hint} typing={peerTyping} phone={phone} onOpenPath={onOpenPath} onAutomatic={chosenPath.chosen === true ? chosenRoute?.back : undefined} />
  );

  const back: JSX.Element | null = phone && onBack !== null ? (
    <Button variant="ghost" size="icon" onClick={onBack} aria-label="Conversations" title="Back to conversations"
      className="-ml-2 h-[44px] w-[44px] shrink-0 text-muted-foreground hover:text-foreground" data-testid="chat-back">
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </Button>
  ) : null;

  if (liveCall !== null) {
    return (
      <div className="bg-background" data-testid="p2p-chat-header" data-in-call="true" data-while-typing="slim">
        <CallHeaderStrip call={liveCall} title={peerName} path={path} chosenRoute={chosenRoute} leading={back ?? undefined} onOpenSettings={onSettingsClick} onOpenPath={onOpenPath}
          trailing={<ChatHeaderActions peerName={peerName} onSettingsClick={onSettingsClick} onOpenFiles={onOpenFiles} onShare={onShare} calendar={calendar} />} />
        {ids.screens}
      </div>
    );
  }

  return (
    // On a phone: one row of avatar, name and a single-line status beside the actions.
    <div className="border-b border-surface/50 p-4 max-md:py-1 max-md:pl-3 max-md:pr-1 bg-background" data-testid="p2p-chat-header" data-while-typing="slim">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3 max-md:gap-2">
          {back}
          <MemberAvatar username={peerUsername} name={peerName} className={phone ? 'h-[32px] w-[32px]' : 'h-[40px] w-[40px]'} />
          {/* min-w-0, or the name's `truncate` can never fire: a flex item defaults to min-width:auto,
              and a long peer name would render underneath the call and settings buttons. */}
          {phone ? (
            <button type="button" onClick={(): void => setDetailsOpen(true)} aria-haspopup="dialog" data-testid="chat-peer-details"
              className="flex min-h-[44px] min-w-0 flex-col justify-center gap-[2px] rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="block truncate text-[15px] font-semibold leading-tight text-foreground" data-testid="chat-peer-name">{peerName}</span>
              {line}
            </button>
          ) : (
            <div className="flex min-w-0 flex-col gap-[6px]">
              <h3 className="truncate text-[16px] font-semibold leading-tight text-foreground" data-testid="chat-peer-name">{peerName}</h3>
              {line}
            </div>
          )}
        </div>
        <ChatHeaderActions peerName={peerName} onSettingsClick={onSettingsClick} onOpenFiles={onOpenFiles} onShare={onShare} calendar={calendar} call={call} />
      </div>
      {/* A phone's status line has no room for the route: the choice has its own line. */}
      {phone && chosenPath.chosen === true && chosenRoute !== null && <ChosenRouteLine route={chosenRoute.route} onBack={chosenRoute.back} className="py-1 pr-2" />}
      {phone && (
        <ChatDetailsSheet open={detailsOpen} onOpenChange={setDetailsOpen} peerName={peerName} status={status} path={chosenPath}
          kind={ids.kind} openIdentity={ids.open} identityHint={ids.hint} onOpenPath={onOpenPath} />
      )}
      {ids.screens}
    </div>
  );
}
