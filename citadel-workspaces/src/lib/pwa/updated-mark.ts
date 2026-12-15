/**
 * "Updated to the latest version", said for 2 s on the page an update reloads into (owner-approved
 * 2026-12-14). The page that reloads leaves its own build's number in session storage beside the
 * draft handoff (lib/chat/draft-handoff.ts); the new page says it only if it really is a newer
 * build, so a reload that landed on the same one does not claim an update.
 */
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';

export const UPDATED_FROM_KEY: string = 'citadel:updated-from';
/** How long the new page says it. */
export const UPDATED_PILL_MS: number = 2000;

export function markReloadingFrom(storage: HandoffStorage | null, seq: number): void {
  try {
    storage?.setItem(UPDATED_FROM_KEY, String(seq));
  } catch (error: unknown) {
    debugLog('PWA', 'Could not leave the update mark for the next page', error);
  }
}

/** Taken once: whether this page is a newer build than the one that reloaded into it. */
export function takeUpdatedFrom(storage: HandoffStorage | null, runningSeq: number): boolean {
  if (!storage) return false;
  const raw: string | null = storage.getItem(UPDATED_FROM_KEY);
  storage.removeItem(UPDATED_FROM_KEY);
  if (raw === null) return false;
  const from: number = Number(raw);
  return Number.isSafeInteger(from) && runningSeq > from;
}
