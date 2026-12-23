/**
 * Two ends whose media wire versions differ cannot call each other: one end's frames would be
 * unreadable to the other. The invite carries the caller's version; a callee on another declines
 * as 'unsupported', with its own, and both people are told who has to update Citadel.
 */
import type { CallDeclineReason } from '@/types/call-signals';
import { MEDIA_WIRE_VERSION } from './call-constants';

/** Who must update Citadel for the two ends to call each other. */
export type WireMismatch = 'peer-needs-update' | 'self-needs-update';

/** Why a peer's decline ended the call: its own reason, or the version mismatch it meant. */
export type CallDeclineOutcome = CallDeclineReason | WireMismatch;

/** The person who called, whose invite this end could not take. */
export interface IncompatibleInvite {
  caller: { cid: bigint; username: string };
  mismatch: WireMismatch;
}

/** Null when the peer speaks this end's version. A peer that names none predates the field. */
export function wireMismatch(peerVersion: number | undefined): WireMismatch | null {
  if (peerVersion === MEDIA_WIRE_VERSION) return null;
  return peerVersion !== undefined && peerVersion > MEDIA_WIRE_VERSION ? 'self-needs-update' : 'peer-needs-update';
}

/** 'unsupported' is only ever sent for a version mismatch, by this build and by every older one. */
export function declineOutcome(reason: CallDeclineReason, peerVersion: number | undefined): CallDeclineOutcome {
  return reason === 'unsupported' ? (wireMismatch(peerVersion) ?? reason) : reason;
}

export function wireMismatchMessage(mismatch: WireMismatch, name: string): string {
  return mismatch === 'peer-needs-update'
    ? `${name} needs to update Citadel before you can call each other.`
    : `Update Citadel to call ${name}: they are on a newer version.`;
}

/** The callee's notice: the call never rang, so this is the only sign it was made. */
export function incompatibleInviteMessage(invite: IncompatibleInvite): string {
  return `${invite.caller.username} tried to call you. ${wireMismatchMessage(invite.mismatch, invite.caller.username)}`;
}
