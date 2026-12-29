/**
 * A VPN view as its type says. The WASM client gives an absent value as `undefined` where the types
 * it ships say `null`, so a reader that asks `=== null` would take it for a value. Put right once,
 * where an answer comes in (requests.ts, block.ts). Pure.
 */
import type { VpnView } from 'citadel-internal-service-wasm-client';

export function withNulls(value: unknown): unknown {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(withNulls);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, held]: [string, unknown]): [string, unknown] => [key, withNulls(held)]));
}

export function vpnViewFrom(raw: object): VpnView {
  return withNulls(raw) as VpnView;
}
