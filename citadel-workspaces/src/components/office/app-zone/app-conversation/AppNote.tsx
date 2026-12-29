/**
 * One row of a conversation an app shows, in the chat's own bubble (p2p/bubbles). Its text is the
 * app's: plain, with nothing in it a link, and its hidden characters written out (visible-text.ts).
 * What wrote it is a machine, never a member: a square mark, and no picture.
 */
import { memo, type NamedExoticComponent, type ReactNode } from 'react';
import { Check, MonitorSmartphone } from 'lucide-react';
import { formatTime } from '@/components/chat/shared';
import '@/components/chat/shared/chat-text/chat-text.css';
import { BUBBLE_ROW, BubbleStand, BubbleWho } from '@/components/p2p/bubbles/BubbleStand';
import { BUBBLE_BOX, BUBBLE_MAX_WIDTH, getBubbleStyles } from '@/components/p2p/bubbles/types';
import { visibleLine, visibleText } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationAck } from '@/lib/citadel-apps/sdk/generated/ConversationAck';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';

const SMALL: string = 'max-w-full text-xs leading-[16px] text-muted-foreground [overflow-wrap:anywhere]';

export function MachineMark(): JSX.Element {
  return (
    <span aria-hidden="true" data-testid="app-note-mark" className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface text-muted-foreground">
      <MonitorSmartphone className="h-[16px] w-[16px]" />
    </span>
  );
}

function Outcome({ row }: { row: ConversationRow }): JSX.Element | null {
  if (row.acks.length === 0 && row.waiting === null) return null;
  return (
    <ul className={`flex min-w-0 max-w-full list-none flex-col gap-[2px] p-0 ${row.own ? 'items-end' : 'items-start'}`} data-testid="app-note-acks">
      {row.acks.map((ack: ConversationAck, i: number): JSX.Element => (
        <li key={i} className={`${SMALL} flex items-start gap-[4px]`}>
          <Check className="mt-[1px] h-[13px] w-[13px] shrink-0 text-link" aria-hidden="true" />
          <span className="min-w-0 whitespace-pre-wrap">
            <span className="sr-only">Acknowledged by </span>
            <bdi>{visibleLine(ack.by)}</bdi> {formatTime(ack.at_ms)}{ack.text !== null && <>: <bdi>“{visibleText(ack.text)}”</bdi></>}
          </span>
        </li>
      ))}
      {row.waiting !== null && <li className={SMALL}>{visibleLine(row.waiting)}</li>}
    </ul>
  );
}

const toWhom = (label: string): ReactNode => <span className="min-w-0 text-xs [overflow-wrap:anywhere] text-muted-foreground" data-testid="app-note-to"><span aria-hidden="true">→ </span><span className="sr-only">to </span><bdi>{visibleLine(label)}</bdi></span>;

export const AppNote: NamedExoticComponent<{ row: ConversationRow }> = memo(function AppNote({ row }: { row: ConversationRow }): JSX.Element {
  return (
    <div className={`${BUBBLE_ROW} ${BUBBLE_MAX_WIDTH} ${row.own ? 'flex-row-reverse self-end' : ''}`} data-testid="app-note" data-message-id={row.id}>
      <BubbleStand
        isOwn={row.own} picture={<MachineMark />} below={null}
        who={<BubbleWho name={<bdi>{visibleLine(row.sender)}</bdi>} at={row.at_ms} whole>{row.to_label !== null && toWhom(row.to_label)}</BubbleWho>}
        foot={<Outcome row={row} />}
      >
        <div className={`${BUBBLE_BOX} ${getBubbleStyles(row.own, false)}`} data-testid="app-note-bubble">
          <div className="chat-text"><p className="whitespace-pre-wrap" dir="auto">{visibleText(row.text)}</p></div>
        </div>
      </BubbleStand>
    </div>
  );
});
