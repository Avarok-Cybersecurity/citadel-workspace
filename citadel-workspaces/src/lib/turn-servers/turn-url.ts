/**
 * One TURN URL, checked by the rules the workspace server applies
 * (citadel-workspace-types/src/workspace_turn_validate.rs `validate_turn_url`), so the form
 * refuses only what the server would refuse, with the same reason. Pure.
 */

const IPV4: RegExp = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOST_LABEL: RegExp = /^[A-Za-z0-9-]{1,63}$/;

function isIpv6(text: string): boolean {
  if (!/^[0-9A-Fa-f:.]+$/.test(text) || !text.includes(':')) return false;
  try {
    return new URL(`http://[${text}]/`).hostname.length > 0;
  } catch {
    return false;
  }
}

function validHost(host: string): boolean {
  if (IPV4.test(host)) return true;
  const name: string = host.endsWith('.') ? host.slice(0, -1) : host;
  if (name.length === 0 || name.length > 253) return false;
  const labelsOk: boolean = name.split('.').every((l: string): boolean => HOST_LABEL.test(l) && !l.startsWith('-') && !l.endsWith('-'));
  return labelsOk && !/^[0-9.]+$/.test(name);
}

function portProblem(port: string): string | null {
  if (port.length === 0 || port.length > 5 || !/^\d+$/.test(port)) return 'has a port that is not a number';
  const n: number = Number(port);
  return n >= 1 && n <= 65_535 ? null : 'has a port outside 1-65535';
}

function hostAndPortProblem(authority: string): string | null {
  if (authority.startsWith('[')) {
    const close: number = authority.indexOf(']');
    if (close < 0) return 'has an IPv6 address without its closing ]';
    if (!isIpv6(authority.slice(1, close))) return 'has a host that is not a hostname or an IP address';
    const after: string = authority.slice(close + 1);
    if (after === '') return null;
    return after.startsWith(':') ? portProblem(after.slice(1)) : 'has text after its IPv6 address';
  }
  const colon: number = authority.indexOf(':');
  const host: string = colon < 0 ? authority : authority.slice(0, colon);
  const port: string | null = colon < 0 ? null : authority.slice(colon + 1);
  const bad: string | null = port === null ? null : portProblem(port);
  if (bad !== null) return bad;
  return validHost(host) ? null : 'has a host that is not a hostname or an IP address';
}

/** Why the server would refuse `url`, in its words; null when it would take it. */
export function turnUrlProblem(url: string): string | null {
  const tls: boolean = url.startsWith('turns:');
  if (!tls && !url.startsWith('turn:')) return 'must start with turn: or turns:';
  const rest: string = url.slice(tls ? 'turns:'.length : 'turn:'.length);
  const q: number = rest.indexOf('?');
  const authority: string = q < 0 ? rest : rest.slice(0, q);
  const query: string | null = q < 0 ? null : rest.slice(q + 1);
  if (query !== null && query !== 'transport=tcp') {
    if (query !== 'transport=udp') return 'may only end in ?transport=udp or ?transport=tcp';
    if (tls) return 'turns: runs over TLS, so only ?transport=tcp';
  }
  return hostAndPortProblem(authority);
}

/** The host a TURN URL names, an IPv6 address without its brackets; null for a URL that is not one. */
export function turnHost(url: string): string | null {
  const named: RegExpExecArray | null = /^turns?:(?:\[([^\]]+)\]|([^:?[\]]+))/.exec(url);
  return named === null ? null : named[1] ?? named[2];
}
