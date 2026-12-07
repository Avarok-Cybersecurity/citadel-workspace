/**
 * What a peer connect, an offer or a disconnect does for the session this tab acts as.
 *
 * Each handler first keeps the leader's central state for whichever session the notification
 * names, at once; only this, the part for the tab's own session, waits for the tab to be the
 * session it names when that is still settling (sessions/held-arrivals). A peer reconnecting as
 * the account signs in was otherwise answered by a tab that did not yet know it was the account.
 */
import { browserArrivalGate } from '@/lib/sessions/arrival-gate-browser';
import type { ArrivalGate } from '@/lib/sessions/arrival-gate';
import { debugLog } from '@/lib/debug-config';
import type { AutoConnectState } from './state';
import { getCurrentCid } from './cid-resolver';
import { handleConnectionSuccess, handlePeerDisconnect } from './connection-logic';
import { handleIncomingPeerConnect, type IncomingOffer } from './incoming-connect';

export type SessionStep =
  | { readonly kind: 'connected'; readonly peerCid: bigint }
  | { readonly kind: 'disconnected'; readonly peerCid: bigint; readonly variant: 'PeerDisconnect' | 'DisconnectNotification' }
  | { readonly kind: 'offer'; readonly notification: IncomingOffer };

export function sessionSteps(
  state: AutoConnectState,
  broadcastPeerConnected: (localCid: bigint, peerCid: bigint) => void,
): ArrivalGate<SessionStep> {
  const run = async (step: SessionStep, self: bigint): Promise<void> => {
    switch (step.kind) {
      case 'connected':
        if (step.peerCid !== self) handleConnectionSuccess(state, self, step.peerCid, broadcastPeerConnected);
        return;
      case 'disconnected':
        if (step.variant === 'DisconnectNotification') {
          debugLog('P2PAutoConnectService', `[P2PAutoConnect] DisconnectNotification: Peer ${step.peerCid.toString().slice(0, 8)}... session disconnected`);
        }
        handlePeerDisconnect(state, self, step.peerCid);
        return;
      case 'offer':
        await handleIncomingPeerConnect(state, step.notification, broadcastPeerConnected);
    }
  };
  return browserArrivalGate<SessionStep, bigint>({
    label: 'P2PAutoConnectService',
    self: getCurrentCid,
    cidOf: (self: bigint): bigint => self,
    deliver: run,
    notOurs: (step: SessionStep): void => {
      debugLog('P2PAutoConnectService', `Not this tab's session: ${step.kind} left to the tab that is`);
    },
  });
}
