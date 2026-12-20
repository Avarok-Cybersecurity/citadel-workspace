/**
 * What the agent holds of one conversation changed as a whole, not by one message: it took in
 * what another agent of this computer kept, or this window may have missed some of its events
 * (bind-agent-conversations.ts). An open chat reads its history again.
 */
export const HISTORY_CHANGED = 'p2p:history-changed' as const;

export interface HistoryChanged {
  readonly peerCid: bigint;
}
