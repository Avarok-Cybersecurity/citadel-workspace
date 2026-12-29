/**
 * Where a bubble stands, whoever wrote it: a picture beside it on somebody else's, one line above
 * it saying who and when, and what became of it below. The chat's messages stand in it through
 * BubbleColumn; a conversation an app shows (office/app-zone/app-conversation) through its own.
 */
import type { ReactNode } from 'react';
import { formatTime } from '@/components/chat/shared';

/** The row a bubble and its picture share; the bubble stops where BUBBLE_MAX_WIDTH says. */
export const BUBBLE_ROW: string = 'group flex min-w-0 items-start gap-[10px]';

export function BubbleStand({ isOwn, picture, who, children, below, foot }: { isOwn: boolean; picture: ReactNode; who: ReactNode; children: ReactNode; below: ReactNode; foot: ReactNode }): JSX.Element {
  return (
    <>
      {!isOwn && picture}
      <div className={`flex min-w-0 flex-col gap-[4px] ${isOwn ? 'items-end' : 'items-start'}`}>
        {who}
        {children}
        {below}
        {foot}
      </div>
    </>
  );
}

/**
 * The line above a bubble. `name` is null where the conversation has one other person. `whole`
 * never cuts the name: what follows it takes a second line where one is too narrow for both.
 */
export function BubbleWho({ name, at, whole, children }: { name: ReactNode | null; at: number | bigint; whole: boolean; children: ReactNode }): JSX.Element {
  const after: JSX.Element = (
    <>
      <span className="shrink-0 text-xs text-muted-foreground" data-testid="message-timestamp">{formatTime(at)}</span>
      {children}
    </>
  );
  return (
    <div className={`flex max-w-full items-baseline gap-x-[8px] leading-[18px] ${whole ? 'flex-wrap' : ''}`} data-testid="message-who">
      {name !== null && <span className={`${whole ? 'min-w-0 [overflow-wrap:anywhere]' : 'truncate'} text-[length:calc(13rem/14)] font-semibold text-foreground`}>{name}</span>}
      {whole ? <span className="flex min-w-0 max-w-full items-baseline gap-[8px]">{after}</span> : after}
    </div>
  );
}
