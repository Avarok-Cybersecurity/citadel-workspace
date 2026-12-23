/**
 * What every outgoing call signal says about where it comes from, put on at the one place
 * signals leave (the call transport) so that no sender can forget it: an accept names the
 * window that answers (answering-window.ts), and a heartbeat names the connection this end's
 * media with that peer is on (binding-agreement.ts).
 *
 * Keys are added only when there is a value: a signal is CBOR-encoded, where an explicit
 * undefined is a value on the wire and not an absence.
 */
import type { CallSignalPayload } from '@/types/p2p-commands';
import { callIdentity, type CallIdentity } from './call-identity';

export function stamped(peerCid: bigint, signal: CallSignalPayload, identity: CallIdentity = callIdentity): CallSignalPayload {
  if (signal.kind === 'CallAccept') return { ...signal, window: identity.window };
  if (signal.kind === 'CallHeartbeat') {
    const connection: string | null = identity.bindingFor(peerCid)?.peerConnection ?? null;
    return connection === null ? signal : { ...signal, peer_connection: connection };
  }
  return signal;
}

/** The refusal an agent gives a window that does not hold the media session (`MediaRefusal`). */
export const OWNED_BY_ANOTHER_WINDOW: 'OwnedByAnotherWindow' = 'OwnedByAnotherWindow';
/** Why an agent closed a session this window did not ask it to close (`MediaCloseReason`). */
export const MOVED_TO_ANOTHER_WINDOW: 'MovedToAnotherWindow' = 'MovedToAnotherWindow';
