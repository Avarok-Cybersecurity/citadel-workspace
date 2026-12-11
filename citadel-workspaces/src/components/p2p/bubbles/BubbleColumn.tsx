/**
 * What stands round a message's bubble, whatever kind it is: the sender's picture, their name and
 * the time on one line above it, and for your own messages the time and what became of it below.
 *
 * Written once because the kinds had drifted: only text said who wrote it in a channel, and each
 * kind put the time inside its own bubble.
 */
import type { ReactNode } from 'react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { formatTime } from '@/components/chat/shared';
import { BubbleFooter, EditedMark } from './BubbleFooter';
import type { BaseBubbleProps } from './types';

/** The row a bubble and its picture share; the bubble stops where BUBBLE_MAX_WIDTH says. */
export const BUBBLE_ROW: string = 'group flex min-w-0 items-start gap-[10px]';

interface BubbleColumnProps extends BaseBubbleProps {
  /** The bubble itself. */
  children: ReactNode;
  /** Between the bubble and what is said of it: the reaction chips. */
  below?: ReactNode;
}

export function BubbleColumn({ message, isOwn, onRetry, showSenderName, showSenderAvatar, senderName, senderUsername, children, below }: BubbleColumnProps): JSX.Element {
  const name: string = senderName || 'Unknown';
  return (
    <>
      {showSenderAvatar && !isOwn && <MemberAvatar username={senderUsername ?? name} name={name} className="h-[28px] w-[28px] text-[11px]" />}
      <div className={`flex min-w-0 flex-col gap-[4px] ${isOwn ? 'items-end' : 'items-start'}`}>
        {!isOwn && (
          <div className="flex max-w-full items-baseline gap-[8px] leading-[18px]" data-testid="message-who">
            {showSenderName && <span className="truncate text-[length:calc(13rem/14)] font-semibold text-foreground">{name}</span>}
            <span className="shrink-0 text-xs text-muted-foreground" data-testid="message-timestamp">{formatTime(message.timestamp)}</span>
            <EditedMark message={message} />
          </div>
        )}
        {children}
        {below}
        {isOwn && <BubbleFooter message={message} onRetry={onRetry} />}
      </div>
    </>
  );
}
