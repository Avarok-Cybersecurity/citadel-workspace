/**
 * The conversations whose messages are in this browser while the installed agent has the account:
 * one from before it took any leaves them all, and one that failed to take some is tried again.
 *
 * The leader learns it from a move (websocket/kept-messages-move.ts); a follower hears it from
 * the leader (multi-instance/kept-history-relay.ts). Set once each time the page meets the
 * agent, changed or not: an open chat then reads its history again from the agent it is now on.
 */
import type { KeptConversation } from 'citadel-internal-service-wasm-client';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface KeptHistory {
  readonly until: 'agent-updated' | 'retried';
  readonly conversations: readonly KeptConversation[];
}

export const NOTHING_KEPT: KeptHistory = { until: 'retried', conversations: [] };

export const keptHistory: ValueStore<KeptHistory> = createValueStore<KeptHistory>('kept-history', NOTHING_KEPT);

/** Why part of the conversation is not with the agent asked, or null when none is in this browser. */
export function keptHere(kept: KeptHistory, cid: bigint, peerCid: bigint): KeptHistory['until'] | null {
  return kept.conversations.some((c: KeptConversation): boolean => c.cid === cid && c.peer_cid === peerCid) ? kept.until : null;
}
