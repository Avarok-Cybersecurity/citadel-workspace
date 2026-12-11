/**
 * A message's text: the one component every chat surface draws it with (direct, group and space
 * bubbles, the scratchpad, the composer's preview).
 *
 * A markdown message is formatted as it was typed (as-typed.ts); a plain one is shown exactly as
 * typed. In both, web and email addresses are links, which go through DocumentLink: a new tab,
 * severed from this one, for another site; the router for a page of this app.
 */
import { memo, type NamedExoticComponent, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import { DocumentLink } from '@/components/shared/DocumentLink';
import { BUBBLE_TEXT_ATTRIBUTE } from '@/components/chat/shared/bubble-menu/select-text';
import { findLinks, type LinkSpan } from '@/lib/chat/links/find-links';
import { CHAT_REMARK, type ChatTextFormat } from './chat-format';
import { MARKDOWN_ELEMENTS } from './markdown-elements';
import './chat-text.css';

/** Whose colours it sits on: `own` is the reader's bubble, dark in both themes; `peer` the theme's surface. */
export type ChatTextTone = 'own' | 'peer';

export interface ChatTextProps {
  readonly content: string;
  readonly format: ChatTextFormat;
  readonly tone: ChatTextTone;
}

function linked(content: string): ReactNode[] {
  let from: number = 0;
  const parts: ReactNode[] = findLinks(content).flatMap((link: LinkSpan): ReactNode[] => {
    const before: string = content.slice(from, link.start);
    from = link.end;
    return [before, <DocumentLink key={link.start} href={link.href}>{content.slice(link.start, link.end)}</DocumentLink>];
  });
  return [...parts, content.slice(from)];
}

/**
 * Memoized on its three strings: the composer's value lives in the chat root, so every keystroke
 * re-renders the whole loaded history, and each bubble would parse its unchanged text again.
 */
export const ChatText: NamedExoticComponent<ChatTextProps> = memo(function ChatText({ content, format, tone }: ChatTextProps): JSX.Element {
  return (
    <div className="chat-text" data-tone={tone} {...{ [BUBBLE_TEXT_ATTRIBUTE]: '' }}>
      {format === 'markdown'
        ? <ReactMarkdown remarkPlugins={CHAT_REMARK} components={MARKDOWN_ELEMENTS}>{content}</ReactMarkdown>
        : <p className="whitespace-pre-wrap">{linked(content)}</p>}
    </div>
  );
});
