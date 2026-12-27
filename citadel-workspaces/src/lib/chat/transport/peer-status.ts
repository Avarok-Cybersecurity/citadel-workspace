/**
 * A direct chat's status port: the link to the peer, their presence and typing, and the
 * registration that has to complete before messages leave.
 */
import type { P2PMessengerManager } from '@/lib/p2p/p2p-messenger-manager';
import type { PeerPresence } from '@/lib/p2p/p2p-types';
import type { ChatPeer } from '@/lib/chat/chat-peer';
import { p2pAutoConnectService } from '@/lib/p2p-auto-connect-service';
import { p2pRegistrationService } from '@/lib/p2p-registration-service';
import { eventEmitter } from '@/lib/event-emitter';
import { MessagingLayerType } from '@/types/messaging-layer';
import type { AcceptancePort, StatusChange, StatusPort, StatusProbe, StatusSnapshot } from './chat-transport';

/** Whether a registry refresh lists `cid` as registered. */
export function listsRegistered(update: { registeredPeers?: readonly { cid: bigint }[] }, cid: bigint): boolean {
  return update.registeredPeers?.some((p: { cid: bigint }): boolean => p.cid === cid) ?? false;
}

/**
 * Until the contacts have been read, `accepted` is not known and is not denied: a contact's chat
 * opened just after a load said "You aren't connected with …" and offered a request (live audit,
 * 2026-12-26). The first refresh says which it is.
 *
 * Acceptance arrives two ways. A registration this tab sees happen emits 'p2p:peer-registered';
 * one it never saw (accepted while the chat was closed, in another window, or before the
 * registry had loaded) shows up only in the periodic refresh, 'p2p:peers-updated'. Hearing only
 * the first left "it sends when they accept" in the composer of a chat already accepted and
 * connected.
 */
function peerAcceptance(peer: ChatPeer): AcceptancePort {
  return {
    accepted: (): boolean => p2pRegistrationService.isContact(peer.cid) !== false,
    onChange: (listener: (accepted: boolean) => void): (() => void) => {
      let unknown: boolean = p2pRegistrationService.isContact(peer.cid) === null;
      const stops: (() => void)[] = [
        eventEmitter.on('p2p:peer-registered', ({ peer: registered }: { peer: { cid: bigint } }): void => {
          if (registered.cid !== peer.cid) return;
          unknown = false;
          p2pAutoConnectService.poll();
          listener(true);
        }),
        eventEmitter.on('p2p:peers-updated', (update: { registeredPeers?: readonly { cid: bigint }[] }): void => {
          if (listsRegistered(update, peer.cid)) listener(true);
          else if (unknown) listener(false);
          unknown = false;
        }),
      ];
      return (): void => { for (const stop of stops) stop(); };
    },
  };
}

export function peerStatus(messenger: P2PMessengerManager, peer: ChatPeer): StatusPort {
  return {
    snapshot: (): StatusSnapshot => ({
      connected: messenger.isConnected(peer.cid),
      presence: messenger.getConversation(peer.cid)?.presence ?? null,
      typing: [],
    }),

    // A decision, so unknown behaves as not-connected: both lead to the same safe move, which is to try.
    probe: async (): Promise<StatusProbe> => {
      const linked: boolean = (await p2pAutoConnectService.isPeerConnected(peer.cid)) ?? false;
      return {
        connected: messenger.isConnected(peer.cid) || linked,
        presence: linked ? { status: MessagingLayerType.Online, lastUpdate: Date.now() } : null,
      };
    },

    subscribe: (listener: (change: StatusChange) => void): (() => void) => {
      const stops: (() => void)[] = [
        messenger.onTyping((cid: bigint, typing: boolean): void => {
          if (cid === peer.cid) listener({ kind: 'typing', typing: typing ? [{ username: peer.username, name: peer.name }] : [] });
        }),
        messenger.onConnectionChange((cid: bigint, connected: boolean): void => {
          if (cid === peer.cid) listener({ kind: 'connected', connected });
        }),
        messenger.onPresenceChange((cid: bigint, presence: PeerPresence): void => {
          if (cid === peer.cid) listener({ kind: 'presence', presence });
        }),
      ];
      return (): void => { for (const stop of stops) stop(); };
    },

    startTyping: (currentText: () => string): void => messenger.startTypingPolling(peer.cid, currentText),
    stopTyping: (): void => messenger.stopTypingPolling(peer.cid),
    acceptance: peerAcceptance(peer),
  };
}
