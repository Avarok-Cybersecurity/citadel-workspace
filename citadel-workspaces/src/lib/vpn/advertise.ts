/**
 * The admins' VPN policy (10 §10.9), edited whole and saved whole: the ordered list of advertised
 * nodes is both the per-row "Advertise to members" switch and the order, the last tie-break when a
 * member's agent chooses. Pure.
 */
import type { VpnAdvertisePolicy } from 'citadel-workspace-client-ts';

export function withAdvertised(policy: VpnAdvertisePolicy, cid: bigint, on: boolean): VpnAdvertisePolicy {
  const rest: bigint[] = policy.advertised.filter((c: bigint): boolean => c !== cid);
  return { ...policy, advertised: on ? [...rest, cid] : rest };
}

/** Moves an advertised node one place; a node at the end, or not advertised, stays. */
export function movedBy(policy: VpnAdvertisePolicy, cid: bigint, by: -1 | 1): VpnAdvertisePolicy {
  const list: bigint[] = [...policy.advertised];
  const at: number = list.indexOf(cid);
  const to: number = at + by;
  if (at < 0 || to < 0 || to >= list.length) return policy;
  [list[at], list[to]] = [list[to], list[at]];
  return { ...policy, advertised: list };
}
