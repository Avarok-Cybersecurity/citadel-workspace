/**
 * What a reply shows of the message it answers.
 *
 * Both chat surfaces carried the reference and neither showed it: P2P replies
 * sent `reply_to` and no bubble read it; the group bubble read it only to say
 * "Replying to a message". The quote is resolved from the messages already
 * loaded -- there is no fetch for one message -- so `null` is an honest answer
 * ("not loaded"), not a failure.
 */
import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import { formatOf, type ChatTextFormat } from './chat-text/chat-format';

export interface QuotedMessage {
  readonly id: string;
  readonly authorName: string;
  /** Its first words; the component truncates visually too. One line, or markdown as written, whose line starts mean something. */
  readonly excerpt: string;
  readonly format: ChatTextFormat;
}

const EXCERPT_MAX_CHARS: number = 120;

export function replyExcerpt(text: string, format: ChatTextFormat): string {
  const oneLine: string = format === 'markdown' ? text.trim() : text.replace(/\s+/g, ' ').trim();
  return oneLine.length > EXCERPT_MAX_CHARS
    ? `${oneLine.slice(0, EXCERPT_MAX_CHARS - 1).trimEnd()}…`
    : oneLine;
}

/** A file or document message has no text of its own; its name stands in. */
function p2pQuotableText(message: PaneMessage): string {
  if (message.message_type === 'file_transfer') return message.file_name ?? 'A file';
  if (message.message_type === 'live_document') return message.document_title ?? 'A document';
  return message.content;
}

export function quoteP2PReply<M extends PaneMessage>(
  reply_to: string,
  byId: ReadonlyMap<string, M>,
  authorOf: (message: M) => string,
): QuotedMessage | null {
  const original: M | undefined = byId.get(reply_to);
  if (!original) return null;
  const format: ChatTextFormat = formatOf(original);
  return { id: original.id, authorName: authorOf(original), excerpt: replyExcerpt(p2pQuotableText(original), format), format };
}
