/**
 * Several tabs of one account ringing for one call: the one that answers or
 * declines tells the rest, and the rest stand down. See call-taken-elsewhere.ts.
 */
import { useCallback, useEffect, type MutableRefObject } from 'react';
import { toast } from 'sonner';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceChannel } from '@/lib/multi-instance';
import { CALL_TAKEN, readCallTaken, standsDown, type CallTaken } from '@/lib/call/call-taken-elsewhere';
import type { CallManager } from '@/lib/call/call-manager';
import type { CallState } from '@/lib/call/call-state';
import { CALL_ANSWERED_ELSEWHERE } from '@/lib/call/identity/answering-window';
import { callIdentity } from '@/lib/call/identity/call-identity';
import { onMediaMoved, type MovedOutcome } from '@/lib/call/identity/media-moved';
import { CALL_MOVE_HERE, MOVED_TO_ANOTHER_WINDOW_NOTICE } from '@/lib/call/identity/held-elsewhere';
import { CALL_MEDIA_MOVED } from './use-inbound-media';

export const ANSWERED_ELSEWHERE: string = 'This call was answered in another Citadel tab.';
export const ANSWERED_IN_ANOTHER_WINDOW: string = 'This call was answered in another Citadel window.';

export function useCallTakenElsewhere(
  selfCid: bigint | null,
  managerRef: MutableRefObject<CallManager | null>,
): (callId: string, answered: boolean) => void {
  useEffect(() => {
    return eventEmitter.on(CALL_TAKEN, (payload: unknown): void => {
      const taken: CallTaken | null = readCallTaken(payload);
      const manager: CallManager | null = managerRef.current;
      const state: CallState | null = manager?.getState() ?? null;
      if (!taken || !manager || !state || state.caller === null || !standsDown(taken, selfCid, state)) return;
      // Ended here as the caller leaving would end it: locally, with nothing
      // sent. A CallEnd or CallDecline from THIS tab would reach the caller and
      // undo what the user just chose in the other one.
      void manager.handleSignal(state.caller, '', { kind: 'CallEnd', call_id: state.callId, reason: 'hangup' });
      if (taken.answered) toast(ANSWERED_ELSEWHERE);
    });
  }, [selfCid, managerRef]);

  // Windows that share no tab channel (the installed app beside a browser tab): the caller says
  // which window answered (identity/answering-window.ts), and the agent says when the call's
  // media went to another window of this session.
  useEffect(() => eventEmitter.on(CALL_ANSWERED_ELSEWHERE, (): void => void toast(ANSWERED_IN_ANOTHER_WINDOW)), []);
  useEffect(() => {
    return eventEmitter.on(CALL_MEDIA_MOVED, (): void => {
      const manager: CallManager | null = managerRef.current;
      const state: CallState | null = manager?.getState() ?? null;
      if (!manager || !state) return;
      const outcome: MovedOutcome = onMediaMoved(state, callIdentity.isConfirmedHere(state.callId));
      // The caller named THIS window as the one that answered: the session is taken back.
      if (outcome === 'retake') return void manager.reopenMedia(true);
      if (outcome !== 'stand-down') return;
      // Ended here with nothing sent, as when another tab answers: to this window every peer
      // has left, and the call goes on in the other.
      for (const cid of state.participants.keys()) {
        void manager.handleSignal(cid, '', { kind: 'CallEnd', call_id: state.callId, reason: 'hangup' });
      }
      toast(MOVED_TO_ANOTHER_WINDOW_NOTICE);
    });
  }, [managerRef]);
  // "Move it here": this window takes the call's media from the window that holds it.
  useEffect(() => eventEmitter.on(CALL_MOVE_HERE, (): void => void managerRef.current?.reopenMedia(true)), [managerRef]);

  return useCallback(
    (callId: string, answered: boolean): void => {
      if (selfCid === null) return;
      const taken: CallTaken = { cid: selfCid, callId, answered };
      instanceChannel.send({ type: CALL_TAKEN, targetInstanceId: '*', payload: taken });
    },
    [selfCid],
  );
}
