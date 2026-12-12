/**
 * A message's words on one line, for a quoted reply and the strip above the composer: no marks
 * (`**`, `#`), no elements, and no link, since the quote is itself a button.
 */
import { memo, type NamedExoticComponent } from 'react';
import ReactMarkdown from 'react-markdown';
import { CHAT_REMARK, type ChatTextFormat } from './chat-format';

interface ChatExcerptProps {
  readonly content: string;
  readonly format: ChatTextFormat;
}

/** None allowed and all unwrapped leaves each element's text. */
const NO_ELEMENTS: string[] = [];

export const ChatExcerpt: NamedExoticComponent<ChatExcerptProps> = memo(function ChatExcerpt({ content, format }: ChatExcerptProps): JSX.Element {
  if (format === 'plain') return <>{content}</>;
  return <ReactMarkdown remarkPlugins={CHAT_REMARK} allowedElements={NO_ELEMENTS} unwrapDisallowed>{content}</ReactMarkdown>;
});
