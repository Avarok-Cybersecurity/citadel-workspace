/**
 * A list of documents and files that open in a chat: Recently opened, and a peer view's live
 * documents. Each row names the document and its chat; a row whose chat is gone says so and is
 * not a button. Opening goes to the chat (chat-destination.ts), never to a copy.
 */
import { File, FileText } from 'lucide-react';
import { formatRelative } from '@/lib/format-time';
import type { ChatDestination } from '../chat-destination';
import type { OpenedRow } from './opened-rows';

export interface OpenedListProps {
  readonly heading: string;
  readonly intro: string;
  /** Null until read. */
  readonly rows: readonly OpenedRow[] | null;
  readonly failure: string | null;
  readonly empty: string;
  /** "Opened" or "Shared": what the row's time is. */
  readonly verb: string;
  readonly onOpen: (destination: ChatDestination) => void;
  readonly testId: string;
}

const ROW: string = 'flex min-h-[44px] w-full items-center gap-[10px] rounded-md px-[10px] py-[6px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function when(verb: string, at: number): string {
  const ago: string = formatRelative(at);
  return `${verb} ${ago === 'Just now' ? 'just now' : ago}`;
}

function Row({ row, verb, onOpen }: { row: OpenedRow; verb: string; onOpen: (d: ChatDestination) => void }): JSX.Element {
  const Icon: typeof File = row.kind === 'document' ? FileText : File;
  const { destination } = row;
  const meta: string = `${row.chat ?? 'A chat that is no longer listed'} · ${when(verb, row.at)}`;
  const body: JSX.Element = (
    <>
      <Icon className="h-[16px] w-[16px] shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{row.title}</span>
        <span className="truncate text-xs text-muted-foreground">{meta}</span>
      </span>
      {row.kind === 'document' && <span className="shrink-0 rounded-[3px] border border-border px-[4px] text-xs text-muted-foreground">Live</span>}
    </>
  );
  return (
    <li data-testid="opened-row" data-opened-id={row.id}>
      {destination === null ? (
        <div className={ROW} aria-disabled="true">{body}</div>
      ) : (
        <button type="button" className={`${ROW} hover:bg-surface`} onClick={(): void => onOpen(destination)} aria-label={`${row.title}, in ${row.chat ?? 'a chat'}. ${when(verb, row.at)}`}>{body}</button>
      )}
    </li>
  );
}

export function OpenedList({ heading, intro, rows, failure, empty, verb, onOpen, testId }: OpenedListProps): JSX.Element {
  const headingId: string = `${testId}-heading`;
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-[4px] px-[16px] py-[12px]" data-testid={testId}>
      <h2 id={headingId} className="text-sm font-semibold text-foreground">{heading}</h2>
      <p className="text-xs text-muted-foreground">{intro}</p>
      {failure !== null && <p role="status" className="py-[6px] text-sm text-foreground" data-testid={`${testId}-failure`}>{failure}</p>}
      {rows === null && failure === null && <p className="py-[6px] text-sm text-muted-foreground">Loading…</p>}
      {rows !== null && rows.length === 0 && <p className="py-[6px] text-sm text-muted-foreground" data-testid={`${testId}-empty`}>{empty}</p>}
      {rows !== null && rows.length > 0 && <ul className="flex flex-col">{rows.map((row: OpenedRow) => <Row key={row.key} row={row} verb={verb} onOpen={onOpen} />)}</ul>}
    </section>
  );
}
