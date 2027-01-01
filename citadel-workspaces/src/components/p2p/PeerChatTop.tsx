/**
 * What sits above a direct chat's tabs: the peer's header, the banners that belong to a 1:1
 * Citadel session (paused, waiting for their acceptance) and the docked call. These are
 * properties of the session, not of a chat, so they stay out of the shared pane.
 */
import { useEffect, useState } from 'react';
import { P2PChatHeader } from './P2PChatHeader';
import { registerViewedPeerChat } from '@/components/call/call-stage-presence';
import { LazyNetworkPathDialog } from '@/components/network-path/LazyNetworkPathDialog';
import { PausedBanner } from './PausedBanner';
import { ConnectRequestBanner } from './ConnectRequestBanner';
import { DockedCall } from './DockedCall';
import { useChosenRoute, type ChosenRouteView } from '@/components/network-path/use-chosen-route';
import { usePeerFilesOpener } from './hooks/use-peer-files-opener';
import { usePeerIdentity, type PeerIdentityBinding } from './hooks/use-peer-identity';
import { acceptPeerIdentityKey } from '@/lib/peer-identity/requests';
import { keyChangeSettled } from '@/lib/peer-identity/key-changed-notice';
import { peerLink } from '@/lib/p2p-pause';
import { callCapabilityWhile } from '@/lib/p2p-pause/pause-copy';
import type { DirectCallBinding } from './hooks/use-direct-call';
import type { PeerPauseBinding } from './hooks/use-peer-pause';
import type { ShareLauncher } from '@/components/share/use-share-launcher';
import type { SupervisorPhase } from '@/types/agent-supervisor';
import type { PeerPathReport } from '@/types/ice-servers';
import type { ChatPaneStatus } from '@/components/chat/pane/ChatPane';
import type { ChatPeer } from '@/lib/chat/chat-peer';

interface PeerChatTopProps {
  /** This window's session; null while it is not known. */
  sessionCid: bigint | null;
  peer: ChatPeer;
  /** Whether the caller knew the peer's roster key; without it there is nothing to share. */
  knowsUsername: boolean;
  status: ChatPaneStatus;
  pause: PeerPauseBinding;
  call: DirectCallBinding;
  share: ShareLauncher;
  route: PeerPathReport | null;
  supervisor: SupervisorPhase | null;
  onBack: (() => void) | null;
}

export function PeerChatTop({ sessionCid, peer, knowsUsername, status, pause, call, share, route, supervisor, onBack }: PeerChatTopProps): JSX.Element {
  // A call ringing from this peer rings in this header; the app-wide card stands down (RingingCall).
  useEffect(() => registerViewedPeerChat(peer.cid), [peer.cid]);
  const openFiles: (() => void) | null = usePeerFilesOpener(peer.cid, status.accepted);
  const identity: PeerIdentityBinding = usePeerIdentity(sessionCid, peer.cid);
  const acceptKey = async (fingerprint: string): Promise<void> => {
    if (sessionCid === null) throw new Error('no session');
    await acceptPeerIdentityKey(sessionCid, peer.cid, fingerprint);
    keyChangeSettled(sessionCid, peer.cid);
    identity.refresh();
    await peerLink.reconnect(peer.cid);
  };
  const paused: boolean = pause.status === 'paused';
  // The header is the call while there is one: it speaks of the route the call's media takes.
  const chosenRoute: ChosenRouteView | null = useChosenRoute(sessionCid, peer.cid, call.call === null ? 'messaging' : 'media', status.connected);
  // The route chip opens the network path dialog: on the call's media tab while a call with this
  // peer is on, on the messaging tab otherwise.
  const [pathOpen, setPathOpen] = useState<boolean>(false);
  return (
    <>
      <P2PChatHeader
        peerName={peer.name}
        peerUsername={peer.username}
        peerPresence={status.presence}
        peerTyping={status.typing.length > 0}
        isConnected={status.connected}
        isRegistered={status.accepted}
        paused={paused}
        connectionRoute={route}
        supervisor={supervisor}
        chosenRoute={chosenRoute}
        identity={{ view: identity.view, onAccept: acceptKey }}
        onSettingsClick={status.openSettings ?? ((): void => undefined)}
        onOpenFiles={openFiles}
        onShare={knowsUsername ? (): void => share.open({ kind: 'peer-chat', peerUsername: peer.username, peerName: peer.name }) : undefined}
        calendar={knowsUsername ? { kind: 'peer_chat', peer: peer.username } : undefined}
        onBack={onBack}
        onOpenPath={sessionCid === null ? undefined : (): void => setPathOpen(true)}
        call={{
          canCall: status.connected,
          capability: callCapabilityWhile(pause.status, call.capability),
          onStartCall: call.startCall,
        }}
        liveCall={call.call}
      />
      <LazyNetworkPathDialog open={pathOpen} onOpenChange={setPathOpen} sessionCid={sessionCid} peerCid={peer.cid} initialClass={call.active ? 'media' : 'messaging'} />
      {share.dialog}
      {paused && <PausedBanner busy={pause.busy} onResume={pause.resume} />}
      <ConnectRequestBanner peerCid={peer.cid} peerName={peer.name} peerUsername={knowsUsername ? peer.username : undefined} registered={status.accepted} />
      <DockedCall binding={call} />
    </>
  );
}
