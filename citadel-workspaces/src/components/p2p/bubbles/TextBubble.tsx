import type { ReactNode } from 'react';
import type { ReplyableBubbleProps } from './types';
import { BubbleFrame } from './BubbleFrame';
import { BUBBLE_TEXT_ATTRIBUTE } from '@/components/chat/shared/bubble-menu/select-text';

/**
 * A plain-text message, or -- given `children` -- what a message carries instead of text (a
 * shared file's card), which replaces the text and is not copied as it.
 */
export function TextBubble({ children, ...props }: ReplyableBubbleProps & { children?: ReactNode }): JSX.Element {
  // `pre-wrap` only wraps at EXISTING opportunities, and a pasted URL, path or hash has none: the
  // box's `overflow-wrap: anywhere` (BUBBLE_BOX, in BubbleFrame) breaks it inside the bubble.
  const body: ReactNode = children ?? (
    <p className="text-sm whitespace-pre-wrap" {...{ [BUBBLE_TEXT_ATTRIBUTE]: '' }}>{props.message.content}</p>
  );
  return <BubbleFrame {...props} body={body} copyText={children === undefined ? props.message.content : null} />;
}
