/**
 * The line that asks someone with several devices to keep an older recovery phrase: who sees it,
 * and when it stays away. Closed once, it returns once, a day later or more; closed again, it is
 * gone for that account in this browser. Kept by tenant and CID, as phrase-unchecked.ts is.
 */
import type { AccountDevice, DeviceStanding } from '@/lib/device-pairing/account-devices';
import type { DevicesAsked } from './new-phrase-risk';
import { dbGet, dbPut } from '@/lib/storage-utils';
import type { PhraseAccount } from './phrase-unchecked';

export const KEEP_PHRASE_COPY = {
  label: 'Your recovery phrase',
  line:
    "If you've ever changed your recovery phrase, keep the old one too. Until the next update, don't remove a device " +
    "unless it's lost or stolen, and don't add the same device again.",
  more: 'Learn more',
  detail:
    'Some files may not open on your other devices. Open them on the device you stored them from while it still ' +
    'works, and save copies. Don\'t use "Remove account" to fix this: it can delete the account for good.',
  close: 'Hide this',
} as const;

const RETURNS_AFTER_MS: number = 24 * 60 * 60 * 1000;

interface Closed { times: number; atMs: number }

const keyOf = (account: PhraseAccount): string => `keep-phrase-notice/${encodeURIComponent(account.tenant)}/${account.cid.toString()}`;

async function closedBefore(account: PhraseAccount): Promise<Closed | null> {
  const kept: unknown = await dbGet<unknown>('keyValue', keyOf(account));
  return typeof kept === 'object' && kept !== null && 'times' in kept && 'atMs' in kept ? { times: Number(kept.times), atMs: Number(kept.atMs) } : null;
}

/** Whether the agent clearly knows of a second device: another approved this one, or it approved one that is still there. */
async function hasOtherDevices(devices: DevicesAsked): Promise<boolean> {
  const standing: DeviceStanding = await devices.standing();
  if (standing.role === 'Certified') return true;
  if (standing.role !== 'Primary' || standing.deviceIdHex === null) return false;
  return (await devices.list()).devices.some((d: AccountDevice): boolean => !d.revoked);
}

export async function showsKeepPhrase(account: PhraseAccount, devices: DevicesAsked, nowMs: number): Promise<boolean> {
  const closed: Closed | null = await closedBefore(account);
  if (closed !== null && (closed.times > 1 || nowMs - closed.atMs < RETURNS_AFTER_MS)) return false;
  return hasOtherDevices(devices);
}

export async function closeKeepPhrase(account: PhraseAccount, nowMs: number): Promise<void> {
  const closed: Closed | null = await closedBefore(account);
  await dbPut('keyValue', keyOf(account), { times: (closed?.times ?? 0) + 1, atMs: nowMs });
}
