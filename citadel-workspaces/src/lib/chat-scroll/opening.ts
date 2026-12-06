/**
 * Where a chat opens: at the first message the reader has not read, or at the newest.
 *
 * Pure. The reader's last-read mark comes in as a value (lib/chat/read-marks keeps it), the
 * messages as the pane holds them, and the answer is a decision the scroll shell applies.
 *
 * Unread means written by someone else, after both the mark and the reader's own latest message:
 * replying is proof of having read what came before. System lines are never unread; a "joined
 * the room" line is not something to land on.
 */

/** The newest message the reader has seen in one conversation. */
export interface ReadMark {
  readonly messageId: string;
  /** That message's timestamp (ms), for when the message itself is no longer loaded. */
  readonly at: number;
}

/** What `openingFor` reads of a message. */
export interface OpeningMessage {
  readonly id: string;
  readonly timestamp: number;
  readonly own: boolean;
  readonly system: boolean;
  /** The transport's own delivery state: an incoming 'delivered' message has not been read. */
  readonly status: string;
}

export type Opening =
  | { readonly kind: 'latest' }
  | { readonly kind: 'unread'; readonly firstUnreadId: string; readonly count: number };

export const OPEN_AT_LATEST: Opening = { kind: 'latest' };

/** The index after which messages can be unread, judged by the mark. */
function afterMark(messages: readonly OpeningMessage[], mark: ReadMark): number {
  const at: number = messages.findIndex((m: OpeningMessage): boolean => m.id === mark.messageId);
  if (at !== -1) return at;
  // The marked message is not loaded (older than the page, or deleted): its time decides.
  let last: number = -1;
  messages.forEach((m: OpeningMessage, i: number): void => { if (m.timestamp <= mark.at) last = i; });
  return last;
}

/**
 * With no mark (a conversation never opened on this device), the transport's own read state is
 * the only evidence: an incoming message still 'delivered' is unread. Where a transport has no
 * such state (a group), nothing is, and the chat opens at the newest.
 */
function firstUnseenByStatus(messages: readonly OpeningMessage[], from: number): number {
  for (let i: number = from; i < messages.length; i += 1) {
    const m: OpeningMessage = messages[i];
    if (!m.own && !m.system && m.status === 'delivered') return i;
  }
  return -1;
}

export function openingFor(messages: readonly OpeningMessage[], mark: ReadMark | null): Opening {
  let lastOwn: number = -1;
  messages.forEach((m: OpeningMessage, i: number): void => { if (m.own) lastOwn = i; });
  const from: number = 1 + Math.max(lastOwn, mark === null ? -1 : afterMark(messages, mark));
  const start: number = mark === null ? firstUnseenByStatus(messages, from) : from;
  const unread: readonly OpeningMessage[] = start === -1 ? [] : messages.slice(start);
  const counted: OpeningMessage[] = unread.filter((m: OpeningMessage): boolean => !m.own && !m.system);
  if (counted.length === 0) return OPEN_AT_LATEST;
  return { kind: 'unread', firstUnreadId: counted[0].id, count: counted.length };
}

/** The mark after reading up to `candidate`; null when it would not move the mark forward. */
export function advancedMark(current: ReadMark | null, candidate: ReadMark): ReadMark | null {
  if (current === null) return candidate;
  if (candidate.messageId === current.messageId || candidate.at < current.at) return null;
  return candidate;
}
