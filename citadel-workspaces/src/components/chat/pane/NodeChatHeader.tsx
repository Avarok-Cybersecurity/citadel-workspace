/**
 * What a space's chat says about itself: its rules above the messages, who is typing beside the
 * composer, and, in a document's title bar, who the chat reaches ("12 members, 3 online").
 *
 * Above the messages there is no bar for the count or the typing line: the count is in the list the
 * member circles open, and with them the first message started 279px down an 800px window.
 * The counts are the space's roster, the list receipts are counted against, so "Seen by 2 of 11"
 * and "12 members" cannot disagree. Nothing is shown for a roster not yet known.
 */
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';

interface NodeChatHeaderProps {
  /** The space's rules; null when it has none. */
  rules: string | null;
  documentShown: boolean;
}

export function typingSentence(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}

export function rosterSummary(roster: readonly RosterEntry[]): string {
  const online: number = roster.filter((entry: RosterEntry): boolean => entry.online === true).length;
  return `${roster.length} member${roster.length === 1 ? '' : 's'}, ${online} online`;
}

/** Who is typing, always mounted, so a screen reader hears each change rather than only the first. */
function TypingLine({ typed }: { typed: string | null }): JSX.Element {
  return <span className="min-w-0 truncate text-muted-foreground motion-safe:animate-pulse" aria-live="polite" data-testid="node-chat-typing">{typed ?? ''}</span>;
}

/** The header's roster and typing line where they stand in a document's title bar: whoever is typing, else the counts. */
export function NodeChatTitleNote({ roster, typing }: { roster: readonly RosterEntry[] | null; typing: readonly string[] }): JSX.Element {
  const typed: string | null = typingSentence(typing);
  return (
    <>
      {typed === null && roster !== null && <span data-testid="node-chat-roster">{rosterSummary(roster)}</span>}
      <TypingLine typed={typed} />
    </>
  );
}

/** Who is typing, beside the composer where the eye is; it takes no room while nobody is. */
export function NodeChatTypingNote({ typing }: { typing: readonly string[] }): JSX.Element {
  const typed: string | null = typingSentence(typing);
  return <div className={typed === null ? undefined : 'flex px-4 pt-1 text-xs max-md:px-2'}><TypingLine typed={typed} /></div>;
}

export function NodeChatHeader({ rules, documentShown }: NodeChatHeaderProps): JSX.Element | null {
  if (rules === null) return null;
  return (
    <div className="border-b border-border" data-testid="node-chat-header" data-document-shown={documentShown} data-while-typing="away">
      <div className="px-4 py-2 bg-primary/20" data-testid="channel-rules">
        <p className="text-sm text-primary-accent">{rules}</p>
      </div>
    </div>
  );
}
