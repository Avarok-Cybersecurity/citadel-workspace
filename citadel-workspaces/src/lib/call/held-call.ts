/**
 * Whether the call this tab holds may still make it busy.
 *
 * "On another call" was answered from the state alone, so a call whose end never arrived (a
 * CallEnd lost while the network was down, a leader tab that closed mid-call, a hang-up while
 * this tab slept and its liveness timer did not run) declined every later call as busy until
 * the page was reloaded. A held call is busy only while it shows a sign of life: a status
 * change or a signal from a peer within its own deadline. And a peer who calls again has, by
 * calling, left the 1:1 call we hold with them.
 */
import { CALL_HEARTBEAT_TIMEOUT_MS, CONNECT_TIMEOUT_MS, RING_TIMEOUT_MS } from './call-constants';
import { closeIfFinished } from './media-session-lifecycle';
import { presentPeers } from './call-liveness-binding';
import type { CallManagerInternals } from './call-manager-internals';
import type { CallState } from './call-state';
import type { CallSignalPayload } from '@/types/p2p-commands';

export type HeldCall = 'none' | 'live' | 'ghost' | 'left-by-inviter';

/** How long a call in each status may go without a sign of life before it is a ghost. */
function allowedQuiet(state: CallState): number {
  return state.status === 'active' ? CALL_HEARTBEAT_TIMEOUT_MS : Math.max(RING_TIMEOUT_MS, CONNECT_TIMEOUT_MS);
}

export function heldCallFor(state: CallState | null, inviter: bigint, lastSignOfLife: number, now: number): HeldCall {
  if (!state || state.status === 'ended' || state.status === 'failed') return 'none';
  if (state.home.kind === 'direct' && state.participants.has(inviter)) return 'left-by-inviter';
  return now - lastSignOfLife < allowedQuiet(state) ? 'live' : 'ghost';
}

/**
 * Before an invite is adopted: false when a live call makes this tab busy (the caller is
 * declined and the person told), true once any held call that is not live has been ended.
 */
export async function makeRoomFor(
  m: CallManagerInternals, from: bigint, username: string, invite: Extract<CallSignalPayload, { kind: 'CallInvite' }>,
): Promise<boolean> {
  const current: CallState | null = m.getState();
  const held: HeldCall = heldCallFor(current, from, m.lastSignOfLife(), m.now());
  if (held === 'none') return true;
  if (held === 'live') {
    await m.transport.sendSignal(from, { kind: 'CallDecline', call_id: invite.call_id, reason: 'busy' });
    m.declinedWhileBusy({ caller: { cid: from, username }, video: invite.media.video, direct: !invite.group });
    return false;
  }
  if (current && held === 'ghost') {
    // Best-effort: whoever is still listening for the old call hears that it is over.
    const bye = { kind: 'CallEnd', call_id: current.callId, reason: 'hangup' } as const;
    await Promise.all(presentPeers(current).map((cid: bigint) => m.transport.sendSignal(cid, bye).catch(() => undefined)));
  }
  m.apply({ type: 'ended', reason: 'hangup' });
  await closeIfFinished(m);
  return true;
}
