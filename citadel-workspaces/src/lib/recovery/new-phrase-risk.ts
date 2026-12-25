/**
 * Whether to ask before a new recovery phrase, because some files may then not open on the account's
 * other devices. Known here: whether this is the account's only device so far, and, from the server's
 * list, whether its phrase is still the first one and was never used to recover.
 *
 * A registration gives the password the id 1 and the phrase the id 2 (citadel_user
 * auth/pq/record/mod.rs `PqAuthRecord::new`), and a replaced phrase takes the next free one.
 */
import type { AccountDevice, DeviceStanding } from '@/lib/device-pairing/account-devices';
import type { Send } from '@/lib/sign-in/key-answer';
import type { SignInCredential, StepUp } from '@/lib/sign-in/types';
import { listCredentialsWith, regeneratePhrase } from './console-ops';

/** `several`: the account has other devices. `unsure`: they cannot be ruled out. */
export type PhraseRisk = 'several' | 'unsure';

/** The first phrase's factor id. */
const FIRST_PHRASE_ID: number = 2;

/** The agent's questions about devices this asks (lib/device-pairing/account-devices.ts). */
export interface DevicesAsked {
  standing: () => Promise<DeviceStanding>;
  list: () => Promise<{ devices: AccountDevice[] }>;
}

/** What this device knows of the others; null when it is the account's first and never added one. */
export async function deviceRisk(devices: DevicesAsked): Promise<PhraseRisk | null> {
  try {
    const standing: DeviceStanding = await devices.standing();
    if (standing.role !== 'Primary') return 'several';
    if (standing.deviceIdHex === null) return null;
    const { devices: added } = await devices.list();
    return added.some((d: AccountDevice): boolean => !d.revoked) ? 'several' : 'unsure';
  } catch {
    // The agent would not say (a recovery session may not ask): not known is not safe.
    return 'unsure';
  }
}

/** What the server's list says of the phrase; null when it is the first one and never recovered with. */
export function phraseRisk(credentials: readonly SignInCredential[]): PhraseRisk | null {
  const phrase: SignInCredential | undefined = credentials.find((c: SignInCredential): boolean => c.kind === 'RecoveryPhrase');
  return phrase !== undefined && phrase.id === FIRST_PHRASE_ID && (phrase.last_used_ms ?? null) === null ? null : 'unsure';
}

export type NewPhrase = { readonly words: string[] } | { readonly risk: PhraseRisk };

/** Makes the new phrase where nothing has to be asked first; otherwise nothing has changed, and `risk` says why. */
export async function newPhraseIfSafe(send: Send, devices: DevicesAsked, cid: bigint, stepUp: StepUp): Promise<NewPhrase> {
  const risk: PhraseRisk | null = (await deviceRisk(devices)) ?? phraseRisk((await listCredentialsWith(send, cid, stepUp)).credentials);
  return risk === null ? { words: await regeneratePhrase(send, cid, stepUp) } : { risk };
}
