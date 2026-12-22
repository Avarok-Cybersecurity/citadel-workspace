/**
 * A call whose media another window of this session holds: what this window says and offers.
 *
 * An agent keeps one media session per peer and one window holds it. A window whose open is
 * refused for that reason used to fail its call with the agent's sentence, and told the peer
 * the call had ended in error, while the call was alive and well in the other window. It now
 * keeps the call, says where it is, and offers to move it here: one open that says it takes the
 * session over. The window it is taken from is told by its agent and lets the call go.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { callIdentity, type CallIdentity } from './call-identity';
import { CALL_HELD_ELSEWHERE } from './identity-events';

/** Records that `peer`'s session is, or is no longer, held by another window, and says so. */
export function markHeldElsewhere(peer: bigint, held: boolean, identity: CallIdentity = callIdentity): void {
  const before: number = identity.peersHeldElsewhere().length;
  identity.heldElsewhere(peer, held);
  const after: number = identity.peersHeldElsewhere().length;
  if (before !== after) eventEmitter.emit(CALL_HELD_ELSEWHERE, { held: after > 0 });
}

/** The call ended: nothing is held anywhere any more. */
export function nothingHeldElsewhere(identity: CallIdentity = callIdentity): void {
  for (const peer of identity.peersHeldElsewhere()) markHeldElsewhere(peer, false, identity);
}
