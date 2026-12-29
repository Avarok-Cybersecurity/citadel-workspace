/**
 * What stands round a message's bubble, whatever kind it is: the sender's picture, their name and
 * the time on one line above it, and for your own messages the time and what became of it below.
 *
 * Written once because the kinds had drifted: only text said who wrote it in a channel, and each
 * kind put the time inside its own bubble.
 */
import type { ReactNode } from 'react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { BubbleFooter, EditedMark } from './BubbleFooter';
import { BubbleStand, BubbleWho } from './BubbleStand';
import type { BaseBubbleProps } from './types';

interface BubbleColumnProps extends BaseBubbleProps {
  /** The bubble itself. */
  children: ReactNode;
  /** Between the bubble and what is said of it: the reaction chips. */
  below?: ReactNode;
}

export function BubbleColumn({ message, isOwn, onRetry, showSenderName, showSenderAvatar, senderName, senderUsername, children, below }: BubbleColumnProps): JSX.Element {
  const name: string = senderName || 'Unknown';
  return (
    <BubbleStand
      isOwn={isOwn} below={below}
      picture={showSenderAvatar && <MemberAvatar username={senderUsername ?? name} name={name} className="h-[28px] w-[28px] text-xs" />}
      who={!isOwn && <BubbleWho name={showSenderName ? name : null} at={message.timestamp} whole={false}><EditedMark message={message} /></BubbleWho>}
      foot={isOwn && <BubbleFooter message={message} onRetry={onRetry} />}
    >
      {children}
    </BubbleStand>
  );
}
