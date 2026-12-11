/**
 * Adding to and removing from the outgoing-request list.
 *
 * Extracted from service.ts at the repo's 250-line cap. The three mutators are
 * one shape — change the list, persist it, broadcast it — and getting any of
 * those three steps wrong shows up the same way: a request the UI still thinks
 * is in flight. Keeping them together makes that shape checkable in one place
 * rather than three.
 *
 * The list stays owned by the store; these take it as a context, so nothing
 * here holds state of its own. `current()` rather than a captured array,
 * because `read()` can replace the list with one that includes what is stored.
 */
import { debugLog } from '@/lib/debug-config';
import { removeOutgoingById, removeOutgoingByPeerCid, hasOutgoingRequestTo } from './state';
import type { OutgoingPeerRequest } from './types';
import type { ReadBeforeWrite } from './read-before-write';
import { processPollRequest } from './lifecycle';

export interface OutgoingContext {
  current: () => OutgoingPeerRequest[];
  /** Replaces the store's list; the mutators here never reassign it directly. */
  setRequests: (next: OutgoingPeerRequest[]) => void;
  /** Read before removing, write after changing: see read-before-write.ts. */
  stored: ReadBeforeWrite<OutgoingPeerRequest>;
  broadcast: () => Promise<void>;
}

export async function addOutgoing(ctx: OutgoingContext, request: OutgoingPeerRequest): Promise<void> {
  if (!request.toCid) { debugLog('PeerRegistrationStore', 'Cannot add outgoing request without toCid'); return; }
  if (!request.fromCid) { debugLog('PeerRegistrationStore', 'Cannot add outgoing request without fromCid'); return; }
  if (hasOutgoingRequestTo(ctx.current(), request.toCid, request.fromCid)) {
    debugLog('PeerRegistrationStore', 'Duplicate outgoing request to', request.toCid);
    return;
  }
  if (!request.timeLastSent) request.timeLastSent = request.timestamp || Date.now();
  ctx.setRequests([...ctx.current(), request]);
  debugLog('PeerRegistrationStore', 'Added outgoing request', request);
  await ctx.stored.write();
  await ctx.broadcast();
}

/**
 * Returns the request that was removed, so a caller can name the peer it was
 * about. A refusal notice that says "your request was declined" without saying
 * whose is not worth showing, and this record is the only place the username
 * still exists once the request is gone.
 */
export async function removeOutgoing(
  ctx: OutgoingContext, requestId: string,
): Promise<OutgoingPeerRequest | null> {
  const before: OutgoingPeerRequest[] = ctx.stored.drop((list: OutgoingPeerRequest[]) => removeOutgoingById(list, requestId));
  const changed: boolean = ctx.current().length !== before.length;
  await settle(ctx, changed, `request ${requestId}`);
  return changed ? before.find((r) => r.id === requestId) ?? null : null;
}

export async function removeOutgoingForPeer(
  ctx: OutgoingContext, peerCid: bigint, fromCid?: bigint,
): Promise<void> {
  const before: OutgoingPeerRequest[] = ctx.stored.drop((list: OutgoingPeerRequest[]) => removeOutgoingByPeerCid(list, peerCid, fromCid));
  await settle(ctx, ctx.current().length !== before.length, `request to peer ${peerCid.toString()}`);
}

/**
 * After a drop: announce if memory changed, then write if memory changed or the
 * key is unread (it may hold what was dropped). Announce first, so a write that
 * waits on a read or is refused does not keep a removed request on screen.
 */
async function settle(ctx: OutgoingContext, changed: boolean, what: string): Promise<void> {
  if (changed) {
    debugLog('PeerRegistrationStore', `Removed outgoing ${what}`);
    await ctx.broadcast();
  }
  if (changed || ctx.stored.unread()) await ctx.stored.write();
}

/** Resend every request whose last send is old enough; drop those that are settled. */
export async function resendDue(ctx: OutgoingContext, now: number): Promise<void> {
  if (ctx.current().length === 0) return;
  debugLog('PeerRegistrationStore', 'Poll checking', ctx.current().length, 'outgoing requests');
  let needsPersist: boolean = false;
  for (const request of ctx.current()) {
    const result: 'remove' | 'updated' | 'skip' = await processPollRequest(request, now);
    if (result === 'remove') { await removeOutgoing(ctx, request.id); needsPersist = true; }
    else if (result === 'updated') { needsPersist = true; }
  }
  if (needsPersist) await ctx.stored.write();
}
