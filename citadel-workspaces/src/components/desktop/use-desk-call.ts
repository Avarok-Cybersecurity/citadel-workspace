/**
 * The call this person is in, as the start bar shows it (desk-ports.ts `useCall`): who it is
 * with, how long it has run, and the way back to where it is held. Ringing has its own card;
 * this is a call that is running.
 */
import { useMemo, useRef, type MutableRefObject } from 'react';
import { useCallDuration } from '@/components/call/use-call-duration';
import { openCallHome } from '@/components/call/open-call-home';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import { useCall } from '@/lib/call/call-context';
import type { CallParticipant } from '@/lib/call/call-state';
import { stillInCall } from '@/lib/call/participant-presence';
import type { CallPort } from './desk-ports';

export function useDeskCall(): CallPort | null {
  const { call } = useCall();
  const navigate: GuardedNavigate = useGuardedNavigate();
  const running: boolean = call !== null && (call.status === 'active' || call.status === 'connecting');
  // A call already under way when the desktop opened began at a moment nobody kept: it is shown without a time, never with a made-up one.
  const joinedLate: MutableRefObject<string | null> = useRef<string | null>(call !== null && call.status === 'active' ? call.callId : null);
  const timed: boolean = call !== null && call.status === 'active' && call.callId !== joinedLate.current;
  const elapsed: string = useCallDuration(timed);
  const others: CallParticipant[] = call === null ? [] : [...call.participants.values()].filter(stillInCall);
  const names: string = others.map((p: CallParticipant): string => p.username).join('\n');
  const home: NonNullable<typeof call>['home'] | null = call?.home ?? null;
  const first: CallParticipant | undefined = others[0];
  return useMemo((): CallPort | null => (!running || home === null ? null : {
    reading: { elapsed: timed ? elapsed : null, with: names === '' ? [] : names.split('\n') },
    // Guarded: going back leaves the page an unsaved document may be open on.
    back: (): void => openCallHome(home, first, (to: string): void => { void navigate(to); }),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `first` follows `names`
  }), [running, home, timed, elapsed, names, navigate]);
}
