/**
 * A new claim code, in the browser that created the workspace.
 *
 * Creating a workspace also returns a re-issue secret. For 24 hours, by the control plane's clock,
 * and only while nobody owns the workspace, it buys a new claim code and cancels the old one
 * (deploy/tenant-worker/control/claim-reissue.mjs). Until then it is worth as much as the code, so
 * unlike the code (claim-handoff.ts, memory only) it is kept, but sealed (sealed-secret.ts); it is
 * sent in a request body only, and is deleted once the workspace is claimed, the time is up, or
 * the control plane says it no longer works.
 */
import { openSecret, sealSecret, type SealedSecretStorage, type SealedSlot } from '@/lib/sealed-secret';
import { workspaceKey } from './claim-handoff';
import { ControlPlaneError } from './control-plane-error';
import type { ControlPlane, NewClaimCode } from './control-plane-client';

export interface ReissueGrant {
  readonly slug: string;
  readonly secret: string;
  /** Unix seconds; undefined while a paid workspace's code has not been shown yet. */
  readonly until: number | undefined;
}

const slotOf = (address: string): SealedSlot => ({
  keyId: 'claim-reissue:key',
  id: `claim-reissue:grant:${workspaceKey(address)}`,
  purpose: `citadel-claim-reissue:${workspaceKey(address)}`,
});

export async function rememberGrant(storage: SealedSecretStorage, workspaceHost: string, grant: ReissueGrant): Promise<void> {
  await sealSecret(storage, slotOf(workspaceHost), new TextEncoder().encode(JSON.stringify(grant)));
}

export async function forgetGrant(storage: SealedSecretStorage, workspaceHost: string): Promise<void> {
  await storage.delete(slotOf(workspaceHost).id);
}

/** What this browser may still ask for `address`; null when it did not create it, or the time is up. */
export async function recallGrant(storage: SealedSecretStorage, address: string, nowSeconds: number): Promise<ReissueGrant | null> {
  const opened: Uint8Array | null = await openSecret(storage, slotOf(address));
  if (opened === null) return null;
  const grant: ReissueGrant = JSON.parse(new TextDecoder().decode(opened)) as ReissueGrant;
  if (grant.until === undefined || nowSeconds < grant.until) return grant;
  await forgetGrant(storage, address);
  return null;
}

/** The code of a paid workspace was shown just now: its 24 hours have a known end. */
export async function noteGrantEnds(storage: SealedSecretStorage, workspaceHost: string, until: number, nowSeconds: number): Promise<void> {
  const grant: ReissueGrant | null = await recallGrant(storage, workspaceHost, nowSeconds);
  if (grant !== null) await rememberGrant(storage, workspaceHost, { ...grant, until });
}

export type ReissueOutcome =
  | { readonly kind: 'issued'; readonly code: NewClaimCode }
  /** `ended`: asking again cannot help, and the grant is gone from this browser. */
  | { readonly kind: 'refused'; readonly message: string; readonly ended: boolean };

const ENDED: Readonly<Record<string, string>> = {
  'already-claimed': 'This workspace already has an owner, so its claim code can no longer be replaced. If that is not you, ask the owner to add you.',
  'reissue-expired': 'The 24 hours for a new claim code have passed. Create a new workspace at a different address.',
  'not-creator': 'This browser can no longer issue a new claim code for this workspace. Create a new one at a different address.',
};

export async function askForNewCode(api: Pick<ControlPlane, 'reissueClaimCode'>, storage: SealedSecretStorage, workspaceHost: string, grant: ReissueGrant): Promise<ReissueOutcome> {
  try {
    const code: NewClaimCode = await api.reissueClaimCode(grant.slug, grant.secret);
    await rememberGrant(storage, workspaceHost, { ...grant, until: code.reissueUntil });
    return { kind: 'issued', code };
  } catch (error: unknown) {
    if (!(error instanceof ControlPlaneError)) throw error;
    const ended: string | undefined = error.code === undefined ? undefined : ENDED[error.code];
    if (ended === undefined) return { kind: 'refused', message: error.message, ended: false };
    await forgetGrant(storage, workspaceHost);
    return { kind: 'refused', message: ended, ended: true };
  }
}

/** "until 3:40 PM on Dec 26", in the reader's locale and zone. */
export function untilText(until: number | undefined): string {
  if (until === undefined) return 'for 24 hours after its code is first shown';
  const at: Date = new Date(until * 1000);
  const time: string = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `until ${time} on ${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}
