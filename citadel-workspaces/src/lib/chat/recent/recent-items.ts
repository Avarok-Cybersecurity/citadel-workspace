/**
 * A chat's recently opened documents and files, for its Recent menu: what was opened last comes
 * first, so a person back from signing out finds the document they were working on without
 * scrolling the transcript for its message.
 *
 * What a chat holds is its transcript's (the messages that name a document or a file). The one
 * thing kept beside it is when this account last opened each, with the name it was opened under:
 * a node channel's document has no title but its sharing message's, which may be pages back, so
 * without the name it could not be listed or reopened. Pure (SBIO): the store is recent-store.ts.
 */

export type RecentKind = 'document' | 'file';

/** A document (by its chat document id) or a file (by its transfer id) this account opened in the chat. */
export interface OpenedRecord {
  readonly kind: RecentKind;
  readonly id: string;
  readonly title: string;
  /** Wall-clock milliseconds. */
  readonly openedAt: number;
}

/** What is being opened now; `title` is null when the opener does not know it (a reopen from the menu). */
export interface Opening {
  readonly kind: RecentKind;
  readonly id: string;
  readonly title: string | null;
}

/** A document a loaded message names, and when that message was sent. */
export interface NamedItem {
  readonly kind: RecentKind;
  readonly id: string;
  readonly title: string;
  readonly namedAt: number;
}

/** A row of the Recent menu; `openedAt` is null for one the transcript names but this account never opened. */
export interface RecentItem {
  readonly kind: RecentKind;
  readonly id: string;
  readonly title: string;
  readonly openedAt: number | null;
}

/** Opened records kept per chat: a chat's working set, not its archive (the transcript is that). */
export const RECENT_LIMIT: number = 30;

const same = (a: { kind: RecentKind; id: string }, b: { kind: RecentKind; id: string }): boolean => a.kind === b.kind && a.id === b.id;

/** `records` with `opening` moved to the front at `at`, the least recent dropped past RECENT_LIMIT. */
export function noteOpened(records: readonly OpenedRecord[], opening: Opening, at: number): OpenedRecord[] {
  const known: OpenedRecord | undefined = records.find((r: OpenedRecord): boolean => same(r, opening));
  const title: string | null = opening.title ?? known?.title ?? null;
  if (title === null) return [...records];
  const rest: OpenedRecord[] = records.filter((r: OpenedRecord): boolean => !same(r, opening));
  return [{ kind: opening.kind, id: opening.id, title, openedAt: at }, ...rest]
    .sort((a: OpenedRecord, b: OpenedRecord): number => b.openedAt - a.openedAt)
    .slice(0, RECENT_LIMIT);
}

/** The menu's rows: opened, most recent first; then named but never opened, newest message first. */
export function recentItems(opened: readonly OpenedRecord[], named: readonly NamedItem[]): RecentItem[] {
  const first: RecentItem[] = [...opened]
    .sort((a: OpenedRecord, b: OpenedRecord): number => b.openedAt - a.openedAt)
    .map((r: OpenedRecord): RecentItem => ({ kind: r.kind, id: r.id, title: r.title, openedAt: r.openedAt }));
  const unopened: RecentItem[] = [...named]
    .filter((n: NamedItem): boolean => !opened.some((r: OpenedRecord): boolean => same(r, n)))
    .sort((a: NamedItem, b: NamedItem): number => b.namedAt - a.namedAt)
    .filter((n: NamedItem, i: number, all: NamedItem[]): boolean => all.findIndex((m: NamedItem): boolean => same(m, n)) === i)
    .map((n: NamedItem): RecentItem => ({ kind: n.kind, id: n.id, title: n.title, openedAt: null }));
  return [...first, ...unopened];
}
