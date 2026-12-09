/**
 * The onboarding record, kept in this origin's IndexedDB (storage-utils.ts) so a decision
 * holds across launches: "not now" is asked once, and an invite seen before installing on
 * Android, where the installed app shares the browser's storage, is not asked for again.
 *
 * The record holds a public server address at most; nothing secret is ever written here.
 * What is read back is checked field by field. Anything else (another build's shape, a
 * damaged entry) is reported and read as never having onboarded, which only asks again.
 */
import type { PendingInvite } from './invite-handoff';
import { FRESH_RECORD, type OnboardingRecord } from './onboarding-machine';

export const ONBOARDING_RECORD_KEY: string = 'mobile-onboarding:record';

/** The two calls this needs, so the record can be tested over any key-value store. */
export interface OnboardingStoreIO {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

const PERSISTENCE: ReadonlySet<string> = new Set(['not-asked', 'skipped', 'persisted', 'refused', 'unsupported']);
const NOTIFICATIONS: ReadonlySet<string> = new Set(['not-asked', 'skipped', 'subscribed', 'denied', 'unsupported']);

function inviteOf(value: unknown): PendingInvite | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'object') return undefined;
  const server: unknown = (value as { server?: unknown }).server;
  return typeof server === 'string' && server.length > 0 ? { server } : undefined;
}

/** The stored record, or `null` when what is stored is not one. */
export function parseOnboardingRecord(value: unknown): OnboardingRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const v: Record<string, unknown> = value as Record<string, unknown>;
  const invite: PendingInvite | null | undefined = inviteOf(v.invite);
  if (typeof v.installDeferred !== 'boolean' || invite === undefined) return null;
  if (v.handoff !== 'pending' && v.handoff !== 'done') return null;
  if (typeof v.persistence !== 'string' || !PERSISTENCE.has(v.persistence)) return null;
  if (typeof v.notifications !== 'string' || !NOTIFICATIONS.has(v.notifications)) return null;
  return {
    installDeferred: v.installDeferred,
    invite,
    handoff: v.handoff,
    persistence: v.persistence as OnboardingRecord['persistence'],
    notifications: v.notifications as OnboardingRecord['notifications'],
  };
}

export async function loadOnboardingRecord(io: OnboardingStoreIO, report: (problem: string) => void): Promise<OnboardingRecord> {
  const stored: unknown = await io.get(ONBOARDING_RECORD_KEY);
  if (stored === undefined) return FRESH_RECORD;
  const record: OnboardingRecord | null = parseOnboardingRecord(stored);
  if (record === null) {
    report('the stored onboarding record is not one this build reads; starting onboarding afresh');
    return FRESH_RECORD;
  }
  return record;
}

export function saveOnboardingRecord(io: OnboardingStoreIO, record: OnboardingRecord): Promise<void> {
  return io.put(ONBOARDING_RECORD_KEY, record);
}
