/**
 * What this browser's person has answered about notifications, and how each answer changes it
 * (pure; answer-store.ts keeps it). One record per browser, because the permission is the browser's.
 */
import type { OsPermission } from '@/lib/notification-service/os-decision';

export type AskRecord =
  | { readonly state: 'not-asked' }
  /** "Not now", at this time (wall-clock ms): one reminder is left (ask-rule.ts). */
  | { readonly state: 'later'; readonly at: number }
  /** Answered for good: turned on, refused at the browser's prompt, or "Not now" to the reminder. */
  | { readonly state: 'done' };

export const NOT_ASKED: AskRecord = { state: 'not-asked' };
const DONE: AskRecord = { state: 'done' };

export function afterNotNow(record: AskRecord, now: number): AskRecord {
  return record.state === 'not-asked' ? { state: 'later', at: now } : DONE;
}

/** The browser's prompt was closed without an answer (`default`): that is a "Not now". */
export function afterPermission(record: AskRecord, permission: OsPermission, now: number): AskRecord {
  return permission === 'default' ? afterNotNow(record, now) : DONE;
}

/** The stored record, or null when what is stored is not one. */
export function parseAskRecord(value: unknown): AskRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const { state, at }: { state?: unknown; at?: unknown } = value;
  if (state === 'not-asked' || state === 'done') return { state };
  return state === 'later' && typeof at === 'number' ? { state, at } : null;
}

/** The answer given to phone onboarding's own notifications step, which asked before this did. */
export function recordFromPhoneOnboarding(stored: unknown, now: number): AskRecord {
  const answer: unknown = typeof stored === 'object' && stored !== null ? (stored as { notifications?: unknown }).notifications : undefined;
  if (answer === 'skipped') return { state: 'later', at: now };
  return answer === 'denied' || answer === 'subscribed' ? DONE : NOT_ASKED;
}
