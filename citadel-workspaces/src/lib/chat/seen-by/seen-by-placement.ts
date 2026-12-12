/**
 * Where each reader's face sits in a group or space chat: under the newest message they have seen.
 *
 * Like the common messengers, a face moves down as its person reads, so a conversation shows one
 * row of faces where readers stop, never one on every bubble. Who may appear is decided only here:
 * members now (a roster not yet known shows nobody), never the viewer, and never someone whose
 * cursor names a message this tab does not hold, since that says nothing about the held ones.
 *
 * A writer is not said to have seen their own words: a reader whose cursor is on their own message
 * sits under the newest message by someone else before it, which their cursor says they have seen.
 *
 * Pure. The cursors arrive in the order they last moved, oldest move first (a JavaScript Map keeps
 * insertion order, and the stores that hold them re-insert on each move), so the readers at one
 * message are listed most recent first.
 */
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';

/** One stored message, oldest first; `author` is its writer's username, null when not known. */
export interface HeldMessage {
  readonly id: string;
  readonly author: string | null;
}

export interface SeenByReader {
  readonly username: string;
  readonly name: string;
}

export interface PlacementInputs {
  readonly messages: readonly HeldMessage[];
  /** Member username to the id of the last message they have read, in the order they last moved. */
  readonly cursors: ReadonlyMap<string, string>;
  /** The members now; null while they are not known. */
  readonly members: readonly RosterEntry[] | null;
  readonly selfUsername: string;
}

/** The messages a row of faces stands under, each with its readers, most recent first. */
export function placeReaders({ messages, cursors, members, selfUsername }: PlacementInputs): ReadonlyMap<string, readonly SeenByReader[]> {
  const placed: Map<string, SeenByReader[]> = new Map();
  if (members === null || cursors.size === 0) return placed;
  const nameOf: Map<string, string> = new Map(members.map((m: RosterEntry): [string, string] => [m.username, m.displayName || m.username]));
  const position: Map<string, number> = new Map(messages.map((m: HeldMessage, i: number): [string, number] => [m.id, i]));
  const recentFirst: [string, string][] = [...cursors].reverse();
  for (const [username, upto] of recentFirst) {
    const name: string | undefined = nameOf.get(username);
    if (username === selfUsername || name === undefined) continue;
    let at: number = position.get(upto) ?? -1;
    while (at >= 0 && messages[at].author === username) at -= 1;
    if (at < 0) continue;
    const id: string = messages[at].id;
    const readers: SeenByReader[] = placed.get(id) ?? [];
    readers.push({ username, name });
    placed.set(id, readers);
  }
  return placed;
}
