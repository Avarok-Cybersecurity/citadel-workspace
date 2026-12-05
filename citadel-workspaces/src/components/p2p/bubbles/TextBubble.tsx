import type { ReactNode } from 'react';
import type { ReplyableBubbleProps } from './types';
import { BubbleFrame } from './BubbleFrame';
import { BUBBLE_TEXT_ATTRIBUTE } from '@/components/chat/shared/bubble-menu/select-text';

/**
 * A plain-text message, or -- given `children` -- what a message carries instead of text (a
 * shared file's card), which replaces the text and is not copied as it.
 */
export function TextBubble({ children, ...props }: ReplyableBubbleProps & { children?: ReactNode }): JSX.Element {
  // break-words, like the group bubble beside it. `pre-wrap` only wraps at EXISTING
  // opportunities, and a pasted URL or path has none -- so it painted outside the bubble and was
  // cut at the panel edge, unreadable and unselectable. The most common long string a chat user
  // produces.
  const body: ReactNode = children ?? (
    <p className="text-sm whitespace-pre-wrap break-words" {...{ [BUBBLE_TEXT_ATTRIBUTE]: '' }}>{props.message.content}</p>
  );
  return <BubbleFrame {...props} body={body} copyText={children === undefined ? props.message.content : null} />;
}
