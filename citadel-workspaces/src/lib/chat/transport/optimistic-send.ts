/**
 * The reader's own message, in the conversation the moment Send is pressed, in every chat kind.
 *
 * A direct message used to appear only when the agent announced the stored copy, after the sender
 * had asked whether the peer was connected and waited on CheckState: the text sat in the composer
 * for seconds before it moved. Here the bubble is drawn at once, "pending", and the composer clears
 * in the same frame; the transport's copy later takes its place (reconcile-list), settled by the id
 * the send was given. A send the transport refuses outright keeps its bubble, marked failed with the
 * reason, for Retry or Edit: its words are never lost and never pushed back into the composer.
 * Until the transport has taken it, the message is held in chat/unsent-messages.ts, which keeps the page
 * from reloading over it; a refused one left there (by a reload, or by another chat being opened) is
 * shown again as refused.
 * No I/O of its own: the adapter's wire does the sending.
 */
import { describeFailure } from '@/lib/failure-message';
import type { LinkCard } from '@/lib/chat/link-card/link-card';
import { failedIn, failUnsent, holdUnsent, releaseUnsent, retryUnsent, unsentMessages, type UnsentMessage, type UnsentPlace } from '@/lib/chat/unsent-messages';
import type { EchoFields, PendingSends } from './pending-group-sends';
import type { ChatMessage, HistoryEvent, HistoryPort, SendPort, TextSend } from './chat-transport';

/** What was typed, as it goes out again on Retry or after an Edit. */
export interface Outbound {
  readonly content: string;
  readonly messageType: TextSend['messageType'];
  readonly reply_to: string | null;
  readonly card: LinkCard | null;
}

export interface OptimisticWire {
  /** Hands one local copy to the transport; the transport's copy when its answer carries one, else null. */
  deliver(local: ChatMessage, out: Outbound): Promise<ChatMessage | null>;
}

export interface OptimisticSendParams {
  readonly pending: PendingSends;
  /** This chat of this account; null while the tab knows no account. */
  readonly place: () => UnsentPlace | null;
  readonly emit: (event: HistoryEvent) => void;
  /** The bubble shown at Send; throws when this conversation cannot show one yet. */
  readonly draft: (out: Outbound) => ChatMessage;
  /** What a server echo of it carries, null where it settles only by id. */
  readonly echo: (out: Outbound) => EchoFields | null;
  readonly wire: OptimisticWire;
  /** What the transport does with a message it already holds. */
  readonly stored: Pick<SendPort, 'revise' | 'react' | 'retry'>;
  /** Said under a refused bubble when the refusal says nothing a person can read. */
  readonly refused: string;
}

export interface OptimisticSend {
  readonly port: SendPort;
  /** The transport's copy of the local `localId` has arrived; it replaces the bubble, once. */
  settle(localId: string, message: ChatMessage): void;
  /** `base`, which also shows the refused messages of this chat that something else left behind. */
  withLeftBehind(base: HistoryPort): HistoryPort;
}

const outOf = ({ content, messageType, reply_to, card }: TextSend): Outbound => ({ content, messageType, reply_to, card });

export function optimisticSend({ pending, place, emit, draft, echo, wire, stored, refused }: OptimisticSendParams): OptimisticSend {
  const settle = (localId: string, message: ChatMessage): void => {
    if (pending.settleById(localId) === null) return;
    releaseUnsent(localId);
    emit({ kind: 'replaced', localId, message });
  };

  const dispatch = (local: ChatMessage, out: Outbound): void => {
    wire.deliver(local, out).then(
      (answer: ChatMessage | null): void => {
        releaseUnsent(local.id);
        if (answer !== null) settle(local.id, answer);
      },
      // The bubble is the report: it says the send failed, why, and offers Retry.
      (error: unknown): void => {
        const why: string = describeFailure(error, refused);
        const failed: ChatMessage | null = pending.update(local.id, { status: 'failed', error: why });
        // Settled meanwhile by the transport's own copy, or deleted.
        if (failed === null) { releaseUnsent(local.id); return; }
        failUnsent(local.id, why);
        emit({ kind: 'updated', message: { id: failed.id, status: 'failed', error: why } });
      },
    );
  };

  /** Sends a refused local copy again, with new words if given; false when `id` is no such copy. */
  const again = (id: string, content: string | null): boolean => {
    const held: ChatMessage | null = pending.get(id);
    if (held === null || held.status !== 'failed') return false;
    const next: UnsentMessage | null = retryUnsent(id, content);
    if (next === null) {
      // Another view of this chat sent or deleted it: this one's copy goes, and nothing is sent twice.
      if (pending.remove(id)) emit({ kind: 'removed', messageId: id });
      return true;
    }
    const local: ChatMessage | null = pending.update(id, { status: 'pending', error: undefined, content: next.content });
    if (local === null) return false;
    emit({ kind: 'updated', message: { id, status: 'pending', error: undefined, content: next.content } });
    dispatch(local, next);
    return true;
  };

  // `tell`: as an event, for a list already on screen; a page being read carries them itself.
  const adopt = (tell: boolean): void => {
    const here: UnsentPlace | null = place();
    if (here === null) return;
    for (const m of failedIn(here)) {
      if (pending.get(m.id) !== null) continue;
      const local: ChatMessage = { ...draft(m), id: m.id, timestamp: m.timestamp, status: 'failed', error: m.error ?? undefined, unconfirmed: m.unconfirmed };
      pending.add(local, echo(m));
      if (tell) emit({ kind: 'arrived', message: local, incoming: false });
    }
  };

  const withLeftBehind = (base: HistoryPort): HistoryPort => ({
    ...base,
    loadLatest: (): ReturnType<HistoryPort['loadLatest']> => { adopt(false); return base.loadLatest(); },
    cached: (): readonly ChatMessage[] => { adopt(false); return base.cached(); },
    subscribe: (listener: (event: HistoryEvent) => void): (() => void) => {
      const stopBase: () => void = base.subscribe(listener);
      const stopUnsent: () => void = unsentMessages.subscribe((): void => adopt(true));
      return (): void => { stopBase(); stopUnsent(); };
    },
  });

  const { revise } = stored;
  const port: SendPort = {
    text: async (message: TextSend): Promise<void> => {
      const out: Outbound = outOf(message);
      const local: ChatMessage = draft(out);
      pending.add(local, echo(out));
      holdUnsent({ ...out, id: local.id, place: place(), timestamp: local.timestamp });
      emit({ kind: 'arrived', message: local, incoming: false });
      message.onRecorded();
      dispatch(local, out);
    },
    revise: revise === null ? null : {
      edit: async (messageId: string, content: string): Promise<void> => {
        if (!again(messageId, content)) await revise.edit(messageId, content);
      },
      remove: async (messageId: string): Promise<void> => {
        if (!pending.remove(messageId)) { await revise.remove(messageId); return; }
        releaseUnsent(messageId);
        emit({ kind: 'removed', messageId });
      },
    },
    react: stored.react,
    retry: async (messageId: string): Promise<void> => {
      if (!again(messageId, null)) await stored.retry(messageId);
    },
  };
  return { port, settle, withLeftBehind };
}
