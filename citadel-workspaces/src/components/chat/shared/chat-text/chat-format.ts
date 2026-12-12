/**
 * How a message's text is read: as markdown or exactly as typed, and the markdown that chat speaks.
 */
import type { ComponentProps } from 'react';
import type ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { MessageType } from '@/types/message-protocol';
import { asTyped } from './as-typed';

export type ChatTextFormat = 'markdown' | 'plain';

/** One tilde stays a tilde ("~5 minutes"); two strike, as the composer's toolbar writes them. */
export const CHAT_REMARK: ComponentProps<typeof ReactMarkdown>['remarkPlugins'] = [[remarkGfm, { singleTilde: false }], asTyped];

/**
 * Past these, markdown is shown as typed. The text is a peer's, and markdown can be written to
 * hold or crash the page of everyone who opens the chat: ten thousand `>` on one line nest that
 * deep and overflow the stack, and thousands of unmatched `![` parse for seconds (measured: 9 s
 * at 20,000 characters). Nothing a person writes comes near either bound.
 */
export const MARKDOWN_MAX_CHARS: number = 20_000;
export const MARKDOWN_MAX_MARKS: number = 2_000;
const MARKS: RegExp = /[*_~`![\]]/g;
/** A line that opens more than sixteen quotes or lists one inside the other. */
const NESTED_TOO_DEEP: RegExp = /^(?:[ \t]{0,8}(?:>|[-+*][ \t]|\d{1,9}[.)][ \t])){17}/m;

function drawable(markdown: string): boolean {
  return markdown.length <= MARKDOWN_MAX_CHARS && !NESTED_TOO_DEEP.test(markdown) && (markdown.match(MARKS)?.length ?? 0) <= MARKDOWN_MAX_MARKS;
}

export function formatOf(message: { readonly message_type: MessageType; readonly content: string }): ChatTextFormat {
  return message.message_type === 'markdown' && drawable(message.content) ? 'markdown' : 'plain';
}
