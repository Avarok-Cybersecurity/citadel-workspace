/**
 * The agent greeting's `vpn` field, the runtime gate for every VPN surface (09 §9.3). Kept apart from
 * the VPN's words so the services chunk that reads every greeting carries none of them.
 */
import type { VpnSupport } from 'citadel-internal-service-wasm-client';
import { warnLog } from '@/lib/debug-config';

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
