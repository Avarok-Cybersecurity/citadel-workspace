/**
 * The reader's own message, in the conversation the moment Send is pressed, in every chat kind.
 *
 * A direct message used to appear only when the agent announced the stored copy, after the sender
 * had asked whether the peer was connected and waited on CheckState: the text sat in the composer
 * for seconds before it moved. Here the bubble is drawn at once, "pending", and the composer clears
 * in the same frame; the transport's copy later takes its place (reconcile-list), settled by the id
 * the send was given. A send the transport refuses outright keeps its bubble, marked failed with the
 * reason, for Retry or Edit: its words are never lost and never pushed back into the composer.
 * No I/O of its own: the adapter's wire does the sending.
 */
import { describeFailure } from '@/lib/failure-message';
import type { LinkCard } from '@/lib/chat/link-card/link-card';
import type { EchoFields, PendingSends } from './pending-group-sends';
import type { ChatMessage, HistoryEvent, SendPort, TextSend } from './chat-transport';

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
}

const outOf = ({ content, messageType, reply_to, card }: TextSend): Outbound => ({ content, messageType, reply_to, card });

export function optimisticSend({ pending, emit, draft, echo, wire, stored, refused }: OptimisticSendParams): OptimisticSend {
  const outbound: Map<string, Outbound> = new Map<string, Outbound>();

  const settle = (localId: string, message: ChatMessage): void => {
    if (pending.settleById(localId) === null) return;
    outbound.delete(localId);
    emit({ kind: 'replaced', localId, message });
  };

  const dispatch = (local: ChatMessage, out: Outbound): void => {
    wire.deliver(local, out).then(
      (answer: ChatMessage | null): void => { if (answer !== null) settle(local.id, answer); },
      // The bubble is the report: it says the send failed, why, and offers Retry.
      (error: unknown): void => {
        const failed: ChatMessage | null = pending.update(local.id, { status: 'failed', error: describeFailure(error, refused) });
        if (failed !== null) emit({ kind: 'updated', message: { id: failed.id, status: 'failed', error: failed.error } });
      },
    );
  };

  /** Sends a refused local copy again, with new words if given; false when `id` is no such copy. */
  const again = (id: string, content: string | null): boolean => {
    const held: ChatMessage | null = pending.get(id);
    const out: Outbound | undefined = outbound.get(id);
    if (held === null || held.status !== 'failed' || out === undefined) return false;
    const next: Outbound = content === null ? out : { ...out, content };
    outbound.set(id, next);
    const local: ChatMessage | null = pending.update(id, { status: 'pending', error: undefined, content: next.content });
    if (local === null) return false;
    emit({ kind: 'updated', message: { id, status: 'pending', error: undefined, content: next.content } });
    dispatch(local, next);
    return true;
  };

  const { revise } = stored;
  const port: SendPort = {
    text: async (message: TextSend): Promise<void> => {
      const out: Outbound = outOf(message);
      const local: ChatMessage = draft(out);
      pending.add(local, echo(out));
      outbound.set(local.id, out);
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
        outbound.delete(messageId);
        emit({ kind: 'removed', messageId });
      },
    },
    react: stored.react,
    retry: async (messageId: string): Promise<void> => {
      if (!again(messageId, null)) await stored.retry(messageId);
    },
  };
  return { port, settle };
}
