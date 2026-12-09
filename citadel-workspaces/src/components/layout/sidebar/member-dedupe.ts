/**
 * One row per person in the sidebar. A member you also have a direct chat with was listed twice:
 * under the page's members and again under Conversations. Each such person is listed once:
 *
 *  - down in Conversations, while there is room there for their row to be seen without scrolling
 *    the sidebar (`room`, in rows, measured by the caller);
 *  - otherwise up in the members list, which then carries the chat's unread count;
 *  - and never in neither: a member past the rows the members list shows (it shows the first
 *    `shown`, the rest behind "View all") goes down to Conversations whatever the room, since
 *    keeping them up would hide them from both.
 *
 * Pure: who is in each list and the room are inputs.
 */

export interface DedupeInput {
  /** The members list's usernames, in its order. */
  readonly members: readonly string[];
  /** How many of them the list shows before "View all". */
  readonly shown: number;
  /** The usernames with a direct chat, in Conversations' order. */
  readonly chats: readonly string[];
  /** How many more rows fit under Conversations without scrolling; may be negative. */
  readonly room: number;
}

export interface DedupePlan {
  /** Listed only in Conversations. */
  readonly moved: ReadonlySet<string>;
  /** Listed only in the members list, with the chat's unread count. */
  readonly kept: ReadonlySet<string>;
}

export function planDedupe({ members, shown, chats, room }: DedupeInput): DedupePlan {
  const visible: ReadonlySet<string> = new Set(members.slice(0, shown));
  const listed: ReadonlySet<string> = new Set(members);
  const moved: Set<string> = new Set();
  const kept: Set<string> = new Set();
  let free: number = Math.max(0, Math.floor(room));
  for (const name of chats) {
    if (!listed.has(name)) continue;
    if (!visible.has(name)) moved.add(name);
    else if (free > 0) {
      moved.add(name);
      free -= 1;
    } else kept.add(name);
  }
  return { moved, kept };
}

/**
 * The rows that fit under Conversations, counting the rows already moved there as fitting: the
 * free space below the list (`slackPx`, negative when the sidebar scrolls) plus what the moved rows
 * take, in rows. Counting them keeps the answer steady: moving a row down removes one from the
 * members list above as it adds one below, so the free space does not shrink and the plan does not
 * flip back on the next measurement.
 */
export function roomInRows(slackPx: number, movedNow: number, rowPx: number): number {
  if (!(rowPx > 0)) throw new Error(`a sidebar row has no height (${rowPx}px)`);
  return Math.floor((slackPx + movedNow * rowPx) / rowPx);
}
