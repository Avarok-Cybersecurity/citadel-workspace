/**
 * "Switch to this call" on the busy notice (busy-notice.ts): the live call ends, as Leave ends it,
 * and the caller whose invite was declined is called back as they called, audio or video.
 */
import { useEffect } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { DIRECT_CALL, type CallHome } from '@/lib/call/call-state';
import type { DeclinedInvite } from '@/lib/call/call-manager-internals';
import { CALL_SWITCH_REQUESTED } from './busy-notice';

type StartCall = (peers: Array<{ cid: bigint; username: string }>, video: boolean, home: CallHome) => Promise<void>;

export function useSwitchToCaller(leave: () => Promise<void>, startCall: StartCall): void {
  useEffect(() => {
    const onSwitch = (declined: DeclinedInvite): void => {
      void (async (): Promise<void> => {
        await leave();
        await startCall([declined.caller], declined.video, DIRECT_CALL);
      })();
    };
    return eventEmitter.on<DeclinedInvite>(CALL_SWITCH_REQUESTED, onSwitch);
  }, [leave, startCall]);
}
