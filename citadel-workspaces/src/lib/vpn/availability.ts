/**
 * Why the switch cannot be used (10 §10.3): one sentence under the label and at most one action,
 * never a dead control. Null when it can be used. Pure.
 *
 * "Allow…" and "Update" ask the agent to prepare its helper (`VpnAct` PrepareHelper), after which
 * the system shows its own prompt. Owed terms need no action: the terms gate is already up.
 */
import type { VpnFailureReason, VpnSupport } from 'citadel-internal-service-wasm-client';
import { warnLog } from '@/lib/debug-config';
import { BLOCKED_COPY } from './copy';

export type BlockedAction = 'get-app' | 'open-network' | 'allow' | 'update';

export interface Blocked {
  sentence: string;
  /** For an admin who can fix it: "Add one in Network settings." */
  more: string | null;
  action: BlockedAction | null;
}

export interface AvailabilityInput {
  support: VpnSupport;
  offeredCount: number;
  workspace: string;
  /** Holds ManageNetwork. */
  managesNetwork: boolean;
  /** The last refusal from the agent, when it is one the person must act on. */
  refusal: VpnFailureReason | null;
}

const blocked = (sentence: string, action: BlockedAction | null = null, more: string | null = null): Blocked => ({ sentence, more, action });

export function whyBlocked({ support, offeredCount, workspace, managesNetwork, refusal }: AvailabilityInput): Blocked | null {
  if (support === 'NoDevice') return blocked(BLOCKED_COPY.noDevice, 'get-app');
  if (support === 'NeedsHelper') return blocked(BLOCKED_COPY.needsHelper, 'allow');
  if (typeof support === 'object') return blocked(BLOCKED_COPY.helperOutdated, 'update');
  if (refusal === 'TermsNotAccepted') return blocked(BLOCKED_COPY.terms);
  if (typeof refusal === 'object' && refusal !== null) return blocked(BLOCKED_COPY.onElsewhere);
  if (offeredCount === 0) {
    return managesNetwork
      ? blocked(BLOCKED_COPY.notOffered(workspace), 'open-network', BLOCKED_COPY.notOfferedAdmin)
      : blocked(BLOCKED_COPY.notOffered(workspace));
  }
  return null;
}

/** The greeting's `vpn`: absent or null (WASM gives undefined) is an agent built without VPN. */
export function greetingVpn(greeting: Record<string, unknown>): VpnSupport | null {
  const value: unknown = greeting.vpn;
  if (value == null) return null;
  if (value === 'NoDevice' || value === 'NeedsHelper' || value === 'Ready') return value;
  if (typeof value === 'object' && 'HelperOutdated' in value) return value as VpnSupport;
  // A value this page does not know is a newer agent's, in a state this page cannot draw truthfully:
  // it shows no section rather than guess one, and says so.
  warnLog('Vpn', 'the agent greeted with a VPN support value this page does not know; the VPN section is hidden', value);
  return null;
}
