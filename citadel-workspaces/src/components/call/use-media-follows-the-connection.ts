/**
 * The call's media follows the browser's connection, and the agent's word on it.
 *
 * A new connection serves a session only once it has claimed it, and the claim
 * is announced in every tab (claim-relay.ts). That is the moment the call's
 * media sessions are opened again; CallManager.reopenMedia says what happens
 * when one cannot be.
 *
 * The agent also says when it will not send a frame: a MediaSessionFailed that
 * answers no open. CallManager.mediaRefused decides which those are, counts
 * them and opens that peer's session again (lib/call/send-refusal.ts).
 */
import { useEffect, type MutableRefObject } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { SESSION_CLAIMED, type ClaimedEvent } from '@/lib/multi-instance/claim-relay';
import type { CallManager } from '@/lib/call/call-manager';

export function useMediaFollowsTheConnection(selfCid: bigint | null, managerRef: MutableRefObject<CallManager | null>): void {
  useEffect(() => {
    return eventEmitter.on<ClaimedEvent>(SESSION_CLAIMED, (event: ClaimedEvent): void => {
      if (selfCid === null || event.cid !== selfCid) return;
      // The connection that held the sessions is gone, so nothing is taken from anyone.
      void managerRef.current?.reopenMedia(false);
    });
  }, [selfCid, managerRef]);

  useEffect(() => {
    if (selfCid === null) return;
    const onMessage = (message: Record<string, unknown>): void => {
      // The one test kept on the landing path; reading the refusal loads with the first one (media-refusal.ts).
      if (message.MediaSessionFailed === undefined) return;
      void import('./media-refusal').then(({ refusalFor }): void => {
        const refusal: { peer: bigint; message: string } | null = refusalFor(message, selfCid);
        if (refusal !== null) void managerRef.current?.mediaRefused(refusal.peer, refusal.message);
      });
    };
    eventEmitter.on('websocket-message', onMessage);
    return (): void => { eventEmitter.off('websocket-message', onMessage); };
  }, [selfCid, managerRef]);
}
