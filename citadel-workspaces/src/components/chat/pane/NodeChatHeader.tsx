/**
 * What a space's chat says about itself: its rules above the messages and, in a document's title
 * bar, who the chat reaches ("12 members, 3 online") or who is typing there.
 *
 * Above the messages there is no bar for the count or the typing line: the count is in the list the
 * member circles open, and with them the first message started 279px down an 800px window. Who is
 * typing is a bubble in the conversation itself (TypingBubble), where the reply will appear.
 * The counts are the space's roster, the list receipts are counted against, so "Seen by 2 of 11"
 * and "12 members" cannot disagree. Nothing is shown for a roster not yet known.
 */
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';
import type { Typist } from '@/lib/chat/transport/chat-transport';
import { useMemberPresence, type MemberPresence } from '@/hooks/use-member-presence';
import { typingSentence } from '@/lib/chat/typing/typing-words';

interface NodeChatHeaderProps {
  /** The space's rules; null when it has none. */
  rules: string | null;
  documentShown: boolean;
}

/** `presenceOf` is asked now (use-member-presence): a roster keeps no presence, which would be the moment it arrived. */
export function rosterSummary(roster: readonly RosterEntry[], presenceOf: MemberPresence): string {
  const online: number = roster.filter((entry: RosterEntry): boolean => presenceOf(entry.username) === true).length;
  return `${roster.length} member${roster.length === 1 ? '' : 's'}, ${online} online`;
}

/** Who is typing, for the eye: the pane's TypingAnnouncer says it to a screen reader, once per start. */
function TypingLine({ typed }: { typed: string | null }): JSX.Element {
  return <span className="min-w-0 truncate text-muted-foreground motion-safe:animate-pulse" data-testid="node-chat-typing">{typed ?? ''}</span>;
}

/** The header's roster and typing line where they stand in a document's title bar: whoever is typing, else the counts. */
export function NodeChatTitleNote({ roster, typing }: { roster: readonly RosterEntry[] | null; typing: readonly Typist[] }): JSX.Element {
  const presenceOf: MemberPresence = useMemberPresence();
  const typed: string | null = typingSentence(typing.map((t: Typist): string => t.name));
  return (
    <>
      {typed === null && roster !== null && <span data-testid="node-chat-roster">{rosterSummary(roster, presenceOf)}</span>}
      <TypingLine typed={typed} />
    </>
  );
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
