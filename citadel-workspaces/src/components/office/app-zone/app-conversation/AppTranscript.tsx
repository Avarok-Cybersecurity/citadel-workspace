/** The rows of a conversation an app shows: the chat's own scrolling, days and "new messages" chip. */
import { useMemo, useRef, type RefObject } from 'react';
import { TranscriptDays } from '@/components/chat/shared/TranscriptDays';
import { useStickToBottom, type StickToBottom } from '@/components/chat/use-stick-to-bottom';
import { NewMessagesPill } from '@/components/chat/NewMessagesPill';
import { ScrollArea } from '@/components/ui/scroll-area';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import { AppNote } from './AppNote';

interface Note { readonly id: string; readonly timestamp: bigint; readonly row: ConversationRow }

const written = (note: Note): boolean => note.row.own;

export function AppTranscript({ rows, empty, appName }: { rows: readonly ConversationRow[]; empty: string; appName: string }): JSX.Element {
  const viewport: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const notes: Note[] = useMemo(() => rows.map((row: ConversationRow): Note => ({ id: row.id, timestamp: row.at_ms, row })), [rows]);
  const stick: StickToBottom = useStickToBottom(viewport, notes, `Notes in ${appName}`, written);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ScrollArea ref={viewport} className="flex-1 p-4" data-testid="app-conversation-rows">
        {/* Mounted before its rows, so what arrives is announced: see pane/MessageList. */}
        <div className="space-y-4" role="log" aria-label={`Notes in ${appName}`}>
          {rows.length === 0 && <p className="mx-auto max-w-sm py-16 text-center text-sm text-muted-foreground" data-testid="app-conversation-empty">{visibleLine(empty)}</p>}
          <TranscriptDays messages={notes}>{(note: Note): JSX.Element => <AppNote key={note.id} row={note.row} />}</TranscriptDays>
        </div>
      </ScrollArea>
      <NewMessagesPill count={stick.unseen} onView={stick.reveal} />
    </div>
  );
}
