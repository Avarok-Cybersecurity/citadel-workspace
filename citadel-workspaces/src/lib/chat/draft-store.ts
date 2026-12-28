/**
 * Half-written messages, kept when you look at another conversation.
 *
 * The composer's text was plain component state, and the chat is keyed by peer
 * — deliberately, because an unkeyed composer leaked one conversation's draft
 * into another. So switching conversations unmounted the composer and the draft
 * went with it: mid-message to Alice, you click Bob to check something she
 * asked about, and your paragraph is gone. Silently. Every chat product this
 * one resembles keeps it.
 *
 * The keyed remount stays — it is the fix for the worse bug — and the text
 * lives out here instead, one entry per conversation, in memory. Two things carry it
 * further: a reload the app itself asks for (`exportDrafts`, draft-handoff.ts),
 * and kept-text/, which seals it on this device for when the browser closes.
 */

import { instanceManager } from '@/lib/multi-instance';
import { notifyEach } from '@/lib/notify-listeners';
import { createValueStore, type ValueStore } from '@/lib/value-store';

const drafts: Map<string, string> = new Map<string, string>();
const listeners: Set<() => void> = new Set<() => void>();
const changed = (): void => notifyEach(listeners, 'draft-store');

/** Counts the times kept text came back: a composer already on screen looks again (use-returned-text.ts). */
export const textReturned: ValueStore<number> = createValueStore<number>('returned-text', 0);

/** Calls back when a draft was written or removed here, not when one was put back. */
export function onDraftsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return (): void => { listeners.delete(listener); };
}

/**
 * Drafts are per-account AND per-conversation. One browser holds several
 * accounts at once, and a ClaimSession switches which account a tab runs as;
 * keyed by conversation alone, the account you switched TO saw the other
 * account's half-written message sitting in its composer. Same convention as
 * `scopedSettingsKey` (file-transfer/settings-key.ts), including the bare
 * fallback: a draft typed before any session exists belongs to no account,
 * and silently filing it under one would be worse.
 */
export function scopedDraftKey(conversationKey: string): string {
  const own: bigint | null = instanceManager.cid;
  return own ? `${own.toString()}:${conversationKey}` : conversationKey;
}

/** Remember what is typed but unsent for a conversation. */
export function saveDraft(conversationKey: string, text: string): void {
  // An empty draft is not a draft; keeping it would resurrect a cleared box.
  if (text === '') {
    clearDraft(conversationKey);
    return;
  }
  const key: string = scopedDraftKey(conversationKey);
  if (drafts.get(key) === text) return;
  drafts.set(key, text);
  changed();
}

/** What was typed but unsent, or empty. */
export function loadDraft(conversationKey: string): string {
  return drafts.get(scopedDraftKey(conversationKey)) ?? '';
}

/** Forget a conversation's draft — after a send, or when it is deleted. */
export function clearDraft(conversationKey: string): void {
  if (drafts.delete(scopedDraftKey(conversationKey))) changed();
}

/** Forgets every draft of the account `cid`. */
export function dropDraftsOf(cid: bigint): void {
  for (const key of [...drafts.keys()]) if (key.startsWith(`${cid.toString()}:`)) drafts.delete(key);
}

/** Every draft, keyed exactly as stored, for carrying across one reload. */
export function exportDrafts(): Array<[string, string]> {
  return [...drafts.entries()];
}

/** Put carried drafts back. One typed since the reload is newer, so it wins. */
export function importDrafts(entries: ReadonlyArray<readonly [string, string]>): void {
  for (const [key, text] of entries) {
    if (text !== '' && !drafts.has(key)) drafts.set(key, text);
  }
}

/** Test-only. */
export function clearAllDraftsForTests(): void {
  drafts.clear();
}
