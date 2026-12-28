/**
 * A direct chat's (and the scratchpad's) sends, shown at Send and settled by the request they named.
 *
 * The agent mints a stored message's id, so the id assigned at Send is the request id: the agent
 * echoes it on the Appended event of the stored copy and the send's answer carries the copy itself.
 * Whichever reaches this window first replaces the bubble, once (optimistic-send). The window that
 * sent applies `p2p:message-sent` before the stored copy is announced (conversation-events), so the
 * announcement finds the copy already in the bubble's place and adds nothing. Every other window of
 * the session has no local copy and shows the stored one through the ordinary path.
 *
 * Sends reach the agent in the order they were typed: each waits until the previous one has been
 * stored (or answered), because the messenger's own preparation (connected? CheckState) takes
 * longer for some sends than others, and the agent numbers messages as it stores them.
 */
import type { P2PMessage } from '@/lib/p2p/p2p-types';
import type { SendMessageOptions } from '@/lib/p2p/message-sender-types';
import type { MessageSent } from '@/lib/agent-conversations/conversation-events';
import { wireCard } from '@/lib/chat/link-card/link-card';
import { notifyEach } from '@/lib/notify-listeners';
import type { UnsentPlace } from '@/lib/chat/unsent-messages';
import { optimisticSend, type OptimisticSend, type OptimisticWire, type Outbound } from './optimistic-send';
import { pendingGroupSends, type PendingSends } from './pending-group-sends';
import type { ChatMessage, ChatSelf, HistoryEvent, HistoryPage, HistoryPort, SendPort } from './chat-transport';

export interface PeerSendDeps {
  readonly peerCid: bigint;
  readonly self: ChatSelf | null;
  /** This chat of this account, for what no agent has taken yet. */
  readonly place: () => UnsentPlace | null;
  /** The messenger's send: the agent stores the message and sends it. */
  readonly send: (recipient: bigint, content: string, options: SendMessageOptions) => Promise<P2PMessage>;
  /** Every stored send this window is told of, with the request that asked for it. */
  readonly onSent: (listener: (sent: MessageSent) => void) => () => void;
  /** Stamps a stored message with who wrote it, as the history port does. */
  readonly stamp: (message: P2PMessage) => ChatMessage;
  /** What the messenger does with a message the agent already holds. */
  readonly stored: Pick<SendPort, 'revise' | 'react' | 'retry'>;
  /** A fresh id: the bubble's, and each attempt's request. */
  readonly mintId: () => string;
  readonly now: () => number;
}

export interface PeerLocalSends {
  readonly send: SendPort;
  readonly history: HistoryPort;
}

const NOT_TAKEN: string = 'Your Citadel agent did not take it. Check the connection and retry.';

function orderedWire(deps: PeerSendDeps, attempts: Map<string, string>): OptimisticWire {
  let turn: Promise<void> = Promise.resolve();
  return {
    deliver: (local: ChatMessage, out: Outbound): Promise<ChatMessage | null> => {
      const requestId: string = deps.mintId();
      attempts.set(requestId, local.id);
      let stored!: () => void;
      const storedNow: Promise<void> = new Promise<void>((resolve: () => void): void => { stored = resolve; });
      const sent: Promise<P2PMessage> = turn.then((): Promise<P2PMessage> => deps.send(deps.peerCid, out.content, {
        messageType: out.messageType, reply_to: out.reply_to ?? undefined, linkCard: out.card, requestId, onOptimisticAppend: stored,
      }));
      const settledNow: Promise<void> = sent.then((): void => undefined, (): void => undefined);
      turn = Promise.race([storedNow, settledNow]);
      return sent
        .then((message: P2PMessage): ChatMessage => deps.stamp(message))
        .finally((): void => { attempts.delete(requestId); });
    },
  };
}

function draftOf(deps: PeerSendDeps): (out: Outbound) => ChatMessage {
  return ({ content, messageType, reply_to, card }: Outbound): ChatMessage => ({
    id: deps.mintId(), content, timestamp: deps.now(), index: 0, status: 'pending', message_type: messageType,
    recipient_cid: deps.peerCid,
    ...(deps.self !== null ? { sender_cid: deps.self.cid } : {}),
    ...(reply_to !== null ? { reply_to } : {}),
    ...(card !== null ? { link_preview: wireCard(card) } : {}),
    author: { own: true, name: deps.self?.displayName ?? 'You', username: null }, share: null,
  });
}

/** `base` with the local copies beside it: in every page, in `cached`, and as events. */
function withLocalCopies(base: HistoryPort, pending: PendingSends, listeners: Set<(event: HistoryEvent) => void>, watch: () => () => void): HistoryPort {
  const withPending = (page: HistoryPage): HistoryPage => ({ ...page, messages: [...page.messages, ...pending.all()] });
  return {
    ...base,
    loadLatest: async (): Promise<HistoryPage> => withPending(await base.loadLatest()),
    cached: (): readonly ChatMessage[] => [...base.cached(), ...pending.all()],
    subscribe: (listener: (event: HistoryEvent) => void): (() => void) => {
      listeners.add(listener);
      const stopBase: () => void = base.subscribe(listener);
      const stopWatch: () => void = watch();
      return (): void => { listeners.delete(listener); stopBase(); stopWatch(); };
    },
  };
}

export function peerLocalSends(base: HistoryPort, deps: PeerSendDeps): PeerLocalSends {
  const pending: PendingSends = pendingGroupSends();
  const listeners: Set<(event: HistoryEvent) => void> = new Set();
  const attempts: Map<string, string> = new Map<string, string>();
  const optimistic: OptimisticSend = optimisticSend({
    pending,
    place: deps.place,
    emit: (event: HistoryEvent): void => notifyEach(listeners, 'direct chat sends', event),
    draft: draftOf(deps),
    echo: (): null => null,
    wire: orderedWire(deps, attempts),
    stored: deps.stored,
    refused: NOT_TAKEN,
  });
  const watch = (): (() => void) => deps.onSent(({ peerCid, message, requestId }: MessageSent): void => {
    if (peerCid !== deps.peerCid || requestId === undefined || requestId === null) return;
    const localId: string | undefined = attempts.get(requestId);
    if (localId !== undefined) optimistic.settle(localId, deps.stamp(message));
  });
  return { send: optimistic.port, history: optimistic.withLeftBehind(withLocalCopies(base, pending, listeners, watch)) };
}
