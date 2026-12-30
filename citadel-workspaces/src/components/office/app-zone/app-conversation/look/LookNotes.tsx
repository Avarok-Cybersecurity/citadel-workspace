/**
 * The notes of a conversation in the "landscape" skin: slips with a rule at the side under their
 * days, never chat bubbles. A bot has its square picture and what it says it runs on; a note
 * written here has the app's window mark. Text is the app's, plain (visible-text.ts).
 */
import { memo, useMemo, type NamedExoticComponent } from 'react';
import { formatTime, groupMessagesByDate } from '@/components/chat/shared';
import { visibleLine, visibleText } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationAck } from '@/lib/citadel-apps/sdk/generated/ConversationAck';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import { BotPicture, LookClaim, LookIcon } from './LookArt';

interface Note { readonly timestamp: bigint; readonly row: ConversationRow }

const LookNote: NamedExoticComponent<{ row: ConversationRow }> = memo(function LookNote({ row }: { row: ConversationRow }): JSX.Element {
  const bot: ConversationRow['bot'] = row.bot ?? null;
  return (
    <li className={`al-note${row.own ? ' al-own' : ''}`} data-testid="app-note" data-message-id={row.id}>
      {bot === null ? <span className="al-mark" data-testid="app-note-mark"><LookIcon name={row.own ? 'window' : 'machine'} /></span> : <BotPicture bot={bot} size={40} />}
      <div>
        <div className="meta" data-testid="message-who">
          <b><bdi>{visibleLine(row.sender)}</bdi></b>
          <time dateTime={new Date(Number(row.at_ms)).toISOString()}>{formatTime(row.at_ms)}</time>
          {row.to_label !== null && <span className="to" data-testid="app-note-to">to <bdi>{visibleLine(row.to_label)}</bdi></span>}
        </div>
        {/* Under a note, only what was stated: a row saying nothing was, on every note, is noise. */}
        {bot !== null && bot.claim != null && <LookClaim bot={bot} />}
        <p className="al-slip" dir="auto" data-testid="app-note-bubble">{visibleText(row.text)}</p>
        {row.acks.map((ack: ConversationAck, i: number): JSX.Element => (
          <p key={i} className="al-ack">
            <LookIcon name="check" />
            <span><span className="al-sr">Acknowledged by </span><bdi>{visibleLine(ack.by)}</bdi>, {formatTime(ack.at_ms)}{ack.text !== null && <>: <bdi>“{visibleText(ack.text)}”</bdi></>}</span>
          </p>
        ))}
        {row.waiting !== null && <p className="al-sub">{visibleLine(row.waiting)}</p>}
      </div>
    </li>
  );
});

export function LookNotes({ rows, appName }: { rows: readonly ConversationRow[]; appName: string }): JSX.Element {
  const days: [string, Note[]][] = useMemo(() => Object.entries(groupMessagesByDate(rows.map((row: ConversationRow): Note => ({ timestamp: row.at_ms, row })))), [rows]);
  return (
    <div role="log" aria-label={`Notes in ${appName}`} data-testid="app-conversation-rows">
      {days.map(([day, notes]: [string, Note[]]): JSX.Element => (
        <section key={day} aria-label={day}>
          <p className="al-day"><span className="al-pill" data-testid="day-label">{day}</span></p>
          <ol>{notes.map(({ row }: Note): JSX.Element => <LookNote key={row.id} row={row} />)}</ol>
        </section>
      ))}
    </div>
  );
}
