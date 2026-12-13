/**
 * The reader's own messages between pressing Send and the transport's copy arriving.
 *
 * The bubble is shown at Send (optimistic-send.ts) and this is its only copy until then. A copy the
 * sender minted the id of (a direct message's request, a peer group's message id) settles by that
 * id. The workspace server mints a channel message's id instead and answers the sender with the
 * same notification it broadcasts, so there an echo settles the oldest unfailed local copy with the
 * same text, reply and kind. Two identical sends in flight may settle in either order, and the result
 * is the same two messages either way. A refused send ("Please slow down") keeps its bubble here to
 * retry from: before this the text was simply gone.
 * Pure state, no I/O: the adapter decides when to send and what to tell the pane.
 */
import type { GroupMessage } from '@/types/workspace-entities';
import type { ChatMessage } from './chat-transport';

export type EchoFields = Pick<GroupMessage, 'content' | 'reply_to' | 'message_type'>;

interface Pending {
  message: ChatMessage;
  /** Null where only the id can settle it. */
  readonly echo: Omit<EchoFields, 'content'> | null;
}

const keyOf = (echo: EchoFields): string => `${echo.message_type}\u0000${echo.reply_to ?? ''}\u0000${echo.content}`;

/** What a local copy may change into while it waits: its state, and its words when edited after a refusal. */
export type PendingChange = Partial<Pick<ChatMessage, 'status' | 'error' | 'content'>>;

export interface PendingSends {
  /** Holds `message` as the local copy of a send; `echo` is what a server copy of it carries, null when none comes. */
  add(message: ChatMessage, echo: EchoFields | null): void;
  /** The local id an echo of the reader's own message settles, or null when none is waiting. */
  settle(echo: EchoFields): string | null;
  /** `id` itself, if its local copy is still waiting; then it is no longer held. */
  settleById(id: string): string | null;
  /** Updates a local copy; null when it has already been settled. */
  update(id: string, change: PendingChange): ChatMessage | null;
  /** Drops a local copy the reader deleted; false when it was not held. */
  remove(id: string): boolean;
  get(id: string): ChatMessage | null;
  all(): ChatMessage[];
}

export function pendingGroupSends(): PendingSends {
  const held: Map<string, Pending> = new Map<string, Pending>();
  return {
    add: (message: ChatMessage, echo: EchoFields | null): void => {
      held.set(message.id, { message, echo: echo === null ? null : { reply_to: echo.reply_to, message_type: echo.message_type } });
    },
    settle: (echo: EchoFields): string | null => {
      const key: string = keyOf(echo);
      for (const [id, entry] of held) {
        // A refused send has no echo coming; a later identical send's echo is that send's.
        if (entry.echo === null || entry.message.status === 'failed') continue;
        if (keyOf({ ...entry.echo, content: entry.message.content }) !== key) continue;
        held.delete(id);
        return id;
      }
      return null;
    },
    settleById: (id: string): string | null => (held.delete(id) ? id : null),
    update: (id: string, change: PendingChange): ChatMessage | null => {
      const entry: Pending | undefined = held.get(id);
      if (entry === undefined) return null;
      entry.message = { ...entry.message, ...change };
      return entry.message;
    },
    remove: (id: string): boolean => held.delete(id),
    get: (id: string): ChatMessage | null => held.get(id)?.message ?? null,
    all: (): ChatMessage[] => [...held.values()].map((entry: Pending): ChatMessage => entry.message),
  };
}
