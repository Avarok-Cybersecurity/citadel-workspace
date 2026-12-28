/**
 * Changes to a sent message that are typed and not saved, per account and chat like drafts (draft-store.ts).
 *
 * Only this page has them, so they hold a reload; one that has to happen carries them (chat-carry.ts),
 * and the composer comes back editing the same message. As a draft they would come back as a new one.
 */
import type { MessageType } from '@/types/message-protocol';
import { notifyEach } from '@/lib/notify-listeners';
import { holdReload } from '@/lib/pwa/reload-safety';

/** The message being changed, as the composer names it. */
export interface EditedMessage {
  readonly id: string;
  readonly content: string;
  readonly message_type: MessageType;
}

export interface UnfinishedEdit {
  readonly message: EditedMessage;
  readonly text: string;
}

const edits: Map<string, UnfinishedEdit> = new Map<string, UnfinishedEdit>();
let releaseReload: (() => void) | null = null;
const listeners: Set<() => void> = new Set<() => void>();

/** Calls back when an edit was written or removed here, not when one was put back. */
export function onEditsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return (): void => { listeners.delete(listener); };
}

function hold(): void {
  if (edits.size > 0) { releaseReload ??= holdReload('message edit'); return; }
  releaseReload?.();
  releaseReload = null;
}

/** `key`: scopedDraftKey. Null: saved, cancelled or none. */
export function keepEdit(key: string, edit: UnfinishedEdit | null): void {
  if (edit === null && !edits.has(key)) return;
  if (edit === null) edits.delete(key);
  else edits.set(key, edit);
  hold();
  notifyEach(listeners, 'unfinished-edits');
}

export function editIn(key: string): UnfinishedEdit | null {
  return edits.get(key) ?? null;
}

export function allEdits(): ReadonlyArray<readonly [string, UnfinishedEdit]> {
  return [...edits];
}

/** Forgets every unfinished edit of the account `cid`. */
export function dropEditsOf(cid: bigint): void {
  for (const key of [...edits.keys()]) if (key.startsWith(`${cid.toString()}:`)) edits.delete(key);
  hold();
}

/** Null when there is none. */
export function editsToText(): string | null {
  return edits.size === 0 ? null : JSON.stringify([...edits]);
}

const TYPES: ReadonlySet<unknown> = new Set<MessageType>(['text', 'markdown', 'live_document']);

function isEdit(value: unknown): value is UnfinishedEdit {
  const { message, text }: { message?: { id?: unknown; content?: unknown; message_type?: unknown }; text?: unknown } = Object(value);
  return typeof text === 'string' && typeof message?.id === 'string' && typeof message.content === 'string' && TYPES.has(message.message_type);
}

/** Puts back what `editsToText` gave; an edit begun since is newer and stays. */
export function editsFromText(raw: string): void {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return;
  for (const entry of parsed) {
    if (Array.isArray(entry) && typeof entry[0] === 'string' && isEdit(entry[1]) && !edits.has(entry[0])) edits.set(entry[0], entry[1]);
  }
  hold();
}
