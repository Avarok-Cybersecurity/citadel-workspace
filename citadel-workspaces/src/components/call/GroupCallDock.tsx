import { useCall } from '@/lib/call/call-context';
import { callRoomId } from '@/lib/call/call-state';
import { callAgainOf, type CallAgain } from '@/lib/call/call-again';
import { CallDock } from './CallDock';

/**
 * The call's notices and media stage, below one group conversation's header and no other.
 *
 * Scoped hard by roomId: a DM call (roomId null) or another room's call must
 * never render over this conversation. 'ringing-in' also stays out —
 * until the user joins, ringing belongs to the global incoming-call card and
 * the header's Join button, not a stage the user is not in. 'failed' stays IN,
 * because the failure panel is the only explanation the user gets.
 */
export function GroupCallDock({ roomId }: { roomId: string }): JSX.Element | null {
  const { call, startCall } = useCall();

  const docked: boolean =
    call !== null &&
    callRoomId(call.home) === roomId &&
    call.status !== 'ended' &&
    call.status !== 'ringing-in';

  // The null check re-stated for the compiler: `docked` already implies it,
  // but boolean flags do not narrow the variable they were computed from.
  if (!docked || call === null) return null;
  const again: CallAgain | null = call.status === 'failed' ? callAgainOf(call) : null;

  return <CallDock call={call} onCallAgain={again === null ? undefined : (): Promise<void> => startCall(again.peers, again.video, again.home)} />;
}
