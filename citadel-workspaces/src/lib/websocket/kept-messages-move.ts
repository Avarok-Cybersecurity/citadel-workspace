/**
 * The conversations this browser kept, moved to the installed agent (kept-move.ts says when), and
 * what is still here afterwards, which an open chat says (chat/transport/missing-history.ts).
 */
import { keptConversations, mirrorInstalledAgent, moveKeptMessages, type KeptConversationLeft, type KeptMessagesMoved } from 'citadel-internal-service-wasm-client';
import { keptMover, reportLeft, type KeptMoveDeps } from './kept-move';
import type { MoveBetween } from './kept-files-move';
import type { KeptHistory } from '../agent-conversations/kept-history';

export interface KeptMessagesMoveDeps extends MoveBetween, Pick<KeptMoveDeps<KeptMessagesMoved>, 'taken' | 'following'> {
  /** Told what this browser still has once a move is over, or at once where the agent takes none. */
  readonly settled: (kept: KeptHistory) => void;
}

export function keptMessagesMover({ installed, standby, leaseTtlMs, settled, ...deps }: KeptMessagesMoveDeps): () => Promise<void> {
  const move: () => Promise<void> = keptMover<KeptMessagesMoved>({
    ...deps,
    what: 'conversations',
    moving: (): void => undefined,
    run: (): Promise<KeptMessagesMoved> => moveKeptMessages({
      standby, installed, mirror: () => mirrorInstalledAgent(installed, standby, BigInt(leaseTtlMs)), stopped: (): boolean => !deps.following(),
    }),
    report: ({ moved, left }: KeptMessagesMoved): void => reportLeft('conversations', moved.length, left.map((l: KeptConversationLeft): string => l.why)),
  });
  return async (): Promise<void> => {
    if (!deps.following()) return;
    await move();
    // Asked of this browser's own store, so it is right however the move went.
    settled({ until: deps.taken() ? 'retried' : 'agent-updated', conversations: await keptConversations(standby) });
  };
}
