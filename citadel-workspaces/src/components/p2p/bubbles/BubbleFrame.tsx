/**
 * Everything a text or markdown bubble has besides its body: the quoted reply, the failure line, the
 * reaction chips and the context menu, in the column every kind of bubble stands in (BubbleColumn).
 *
 * Written once for both. They had each declared the same frame and the same action menu, so a
 * change to one (the menu's items, its focus handling) had to be made twice.
 */
import { MAY_NOT_HAVE_BEEN_SENT } from '@/lib/chat/unsent-copy';
import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { getBubbleStyles, BUBBLE_BOX, BUBBLE_MAX_WIDTH, type ReplyableBubbleProps } from './types';
import { ReplyQuote } from '@/components/chat/shared/ReplyQuote';
import { BubbleColumn } from './BubbleColumn';
import { BUBBLE_ROW } from './BubbleStand';
import { ReactionChips } from '@/components/chat/shared/reactions/ReactionChips';
import { BubbleMenu } from '@/components/chat/shared/bubble-menu/BubbleMenu';

interface BubbleFrameProps extends ReplyableBubbleProps {
  body: ReactNode;
  /** What Copy puts on the clipboard; null where the body is not the message's text. */
  copyText: string | null;
}

export function BubbleFrame({
  message, isOwn, onRetry, showSenderName, showSenderAvatar, senderName, senderUsername,
  onEdit, onDelete, onReply, focusComposer, quoted, reactions, body, copyText,
}: BubbleFrameProps): JSX.Element {
  const isFailed: boolean = message.status === 'failed';
  const displayName: string = senderName || 'Unknown';
  const hasActions: boolean = Boolean(onEdit || onDelete || onReply || reactions);
  // min-w-0 on the row and on its column, or BUBBLE_MAX_WIDTH does not hold. A flex item defaults to
  // min-width:auto, and per spec min-width beats max-width -- so one unbreakable child (a <pre> of
  // code, which does not wrap) widened the whole row past the message list: a single long code
  // line measured a 762px bubble inside a 600px list.
  const rowClass: string = `${BUBBLE_ROW} ${BUBBLE_MAX_WIDTH} ${isOwn ? 'flex-row-reverse' : ''}`;

  const content: JSX.Element = (
    <BubbleColumn
      message={message} isOwn={isOwn} onRetry={onRetry} showSenderName={showSenderName} showSenderAvatar={showSenderAvatar} senderName={senderName} senderUsername={senderUsername}
      below={reactions && <ReactionChips binding={reactions} isOwn={isOwn} />}
    >
      <div className={`${BUBBLE_BOX} ${getBubbleStyles(isOwn, isFailed)}`} data-testid="message-bubble">
        {message.reply_to && <ReplyQuote quoted={quoted} isOwn={isOwn} />}
        {body}
        {isOwn && isFailed && (
          <div className="flex items-center gap-1 mt-1.5 text-xs text-destructive-emphasis">
            <AlertCircle className="h-3 w-3" />
            <span>{message.unconfirmed === true ? MAY_NOT_HAVE_BEEN_SENT : 'Failed to send'}</span>
          </div>
        )}
      </div>
    </BubbleColumn>
  );

  if (!hasActions) return <div className={rowClass}>{content}</div>;
  return (
    <BubbleMenu
      message={message} isOwn={isOwn} senderName={displayName} copyText={copyText}
      onEdit={onEdit} onDelete={onDelete} onReply={onReply} focusComposer={focusComposer} reactions={reactions}
      className={rowClass}
    >
      {content}
    </BubbleMenu>
  );
}
