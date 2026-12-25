/**
 * A network as a person types it, `addr/prefix`, IPv4 or IPv6, read into the agent's VpnNetwork.
 * The form only: the agent checks it again before storing (`BadNetwork`). Pure.
 */
import type { VpnNetwork } from 'citadel-internal-service-wasm-client';

const V4_OCTET: string = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const V4: RegExp = new RegExp(`^${V4_OCTET}(\\.${V4_OCTET}){3}$`);

function isV6(addr: string): boolean {
  if (!/^[0-9a-fA-F:]+$/.test(addr) || addr.split('::').length > 2) return false;
  const groups: string[] = addr.split(':').filter((g: string): boolean => g !== '');
  if (groups.some((g: string): boolean => g.length > 4)) return false;
  return addr.includes('::') ? groups.length < 8 : groups.length === 8;
}

export function parseNetwork(text: string): VpnNetwork | null {
  const match: RegExpMatchArray | null = text.trim().match(/^([^/\s]+)\/(\d{1,3})$/);
  if (match === null) return null;
  const [, addr, prefixText] = match;
  const prefix: number = Number(prefixText);
  if (V4.test(addr)) return prefix <= 32 ? { addr, prefix } : null;
  if (isV6(addr)) return prefix <= 128 ? { addr: addr.toLowerCase(), prefix } : null;
  return null;
}

export function networkText(n: VpnNetwork): string {
  return `${n.addr}/${n.prefix}`;
}
