/**
 * Whether a notice has been read, derived from the thing it is about.
 *
 * A message notice used to carry a `read` flag of its own, set by whoever remembered to set it: the
 * bell's panel, and the chat pane on one layout change. Reading the message itself (the agent
 * marking it read when the window came to the front, another tab, the catch-up read) never touched
 * it, so the bell kept a red 1 for a message the reader had already read, until the bell was opened.
 *
 * Now a notice whose item a source holds (a direct message the conversation holds, a group the
 * group store holds) takes its read state from that source and nothing else. Only a notice no
 * source holds (a system notice, a request, a node channel's message) keeps its own record.
 *
 * Pure: the sources are handed in. The registry below is where the app's sources sit.
 */
import { notifyEach } from '@/lib/notify-listeners';
import type { Notification } from './types';

export interface NoticeReadSource {
  /** The read state of each notice whose item this source holds, by notice id; the rest are absent. */
  readStates(notices: readonly Notification[]): ReadonlyMap<string, boolean>;
  /** Calls `onChange` whenever any of those read states may have changed; returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

/** Each held notice's read state, by id; the first source that holds a notice answers for it. */
export function derivedReads(notices: readonly Notification[], sources: Iterable<NoticeReadSource>): Map<string, boolean> {
  const reads: Map<string, boolean> = new Map<string, boolean>();
  for (const source of sources) {
    for (const [id, read] of source.readStates(notices)) if (!reads.has(id)) reads.set(id, read);
  }
  return reads;
}

/** The notices as every surface shows them: a held notice's `read` is its item's. */
export function withDerivedReads(notices: readonly Notification[], reads: ReadonlyMap<string, boolean>): Notification[] {
  return notices.map((notice: Notification): Notification => {
    const read: boolean | undefined = reads.get(notice.id);
    return read === undefined || read === notice.read ? notice : { ...notice, read };
  });
}

const sources: Set<NoticeReadSource> = new Set<NoticeReadSource>();
const listeners: Set<() => void> = new Set<() => void>();
const changed = (): void => notifyEach(listeners, 'notice reads');

/** Adds a source of read state; returns its removal. */
export function registerNoticeReadSource(source: NoticeReadSource): () => void {
  sources.add(source);
  const unsubscribe: () => void = source.subscribe(changed);
  changed();
  return (): void => {
    unsubscribe();
    sources.delete(source);
    changed();
  };
}

export function noticeReadSources(): readonly NoticeReadSource[] {
  return [...sources];
}

/** Calls `listener` whenever a registered source's read states may have changed. */
export function onNoticeReadsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return (): void => { listeners.delete(listener); };
}
