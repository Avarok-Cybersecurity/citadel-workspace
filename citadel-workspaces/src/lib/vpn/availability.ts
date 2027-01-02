/**
 * Why the switch cannot be used (10 §10.3): one sentence under the label and at most one action,
 * never a dead control. Null when it can be used. Pure.
 *
 * "Allow…" and "Update" ask the agent to prepare its helper (`VpnAct` PrepareHelper), after which
 * the system shows its own prompt; so does Try again after VPN support could not put something back.
 * Owed terms need no action: the terms gate is already up.
 */
import type { VpnFailureReason, VpnSupport } from 'citadel-internal-service-wasm-client';
import { BLOCKED_COPY, failureSentence } from './copy';
import { STUCK_COPY, STUCK_RESTART } from './stuck-copy';
import { noServerVpnSentence, type ServerVpn } from './server-vpn';

export type BlockedAction = 'get-app' | 'open-network' | 'allow' | 'update' | 'retry-helper' | 'ask-again';

export interface Blocked {
  sentence: string;
  /** For an admin who can fix it: "Add one in Network settings." */
  more: string | null;
  action: BlockedAction | null;
}

export interface AvailabilityInput {
  support: VpnSupport;
  offeredCount: number;
  /** Whether the workspace's server has VPN at all. */
  serverVpn: ServerVpn;
  /** Hosted by Citadel; null while the address is not known. */
  hosted: boolean | null;
  workspace: string;
  /** Holds ManageNetwork. */
  managesNetwork: boolean;
  /** The last refusal from the agent, when it is one the person must act on. */
  refusal: VpnFailureReason | null;
}

/** What an "Allow…" can come to, other than the permission. */
const ALLOW_FAILED: ReadonlySet<VpnFailureReason> = new Set<VpnFailureReason>(['HelperNotAllowed', 'HelperPromptClosed', 'HelperCannotAsk', 'Unavailable']);

const blocked = (sentence: string, action: BlockedAction | null = null, more: string | null = null): Blocked => ({ sentence, more, action });

export function whyBlocked({ support, offeredCount, serverVpn, hosted, workspace, managesNetwork, refusal }: AvailabilityInput): Blocked | null {
  // First: nothing done on this computer makes VPN work with a server that has none.
  const noServerVpn: string | null = noServerVpnSentence(serverVpn, { hosted, managesNetwork });
  if (noServerVpn !== null) return blocked(noServerVpn);
  if (support === 'NoDevice') return blocked(BLOCKED_COPY.noDevice, 'get-app');
  if (support === 'NeedsPackage') return blocked(BLOCKED_COPY.needsPackage, 'get-app');
  if (support === 'NeedsHelper') {
    // An "Allow…" that came to nothing says why beside the button, which stays.
    const why: string | null = refusal !== null && ALLOW_FAILED.has(refusal) ? failureSentence(refusal, workspace) : null;
    return blocked(BLOCKED_COPY.needsHelper, 'allow', why);
  }
  if (support === 'HelperInUse' || refusal === 'HelperInUse') return blocked(BLOCKED_COPY.helperInUse);
  if (typeof support === 'object') {
    return 'HelperRecoveryFailed' in support ? blocked(STUCK_COPY[support.HelperRecoveryFailed.at], 'retry-helper', STUCK_RESTART) : blocked(BLOCKED_COPY.helperOutdated, 'update');
  }
  if (refusal === 'TermsNotAccepted') return blocked(BLOCKED_COPY.terms);
  if (typeof refusal === 'object' && refusal !== null) {
    if ('LinuxTooOld' in refusal) return blocked(failureSentence(refusal, workspace));
    return 'HelperRecoveryFailed' in refusal ? blocked(STUCK_COPY[refusal.HelperRecoveryFailed.at], 'retry-helper', STUCK_RESTART) : blocked(BLOCKED_COPY.onElsewhere);
  }
  if (offeredCount === 0) {
    // An empty list is a fact only once the server has answered.
    if (serverVpn === 'asking') return blocked(BLOCKED_COPY.asking(workspace));
    if (serverVpn === 'unanswered') return blocked(BLOCKED_COPY.unanswered(workspace), 'ask-again');
    return managesNetwork
      ? blocked(BLOCKED_COPY.notOffered(workspace), 'open-network', BLOCKED_COPY.notOfferedAdmin)
      : blocked(BLOCKED_COPY.notOffered(workspace));
  }
  return null;
}
