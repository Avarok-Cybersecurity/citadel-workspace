/**
 * A dev build may let the in-page agent dial ONE workspace socket of the developer's choosing
 * (`DEV_WORKSPACE_SOCKET`, e.g. a local WebSocket-capable server for an end-to-end run). Production
 * never reads it: vite.config.ts applies this to DEV_CSP only.
 *
 * Exactly one origin -- `ws://` or `wss://`, a host, an explicit port, nothing else -- because a
 * bare scheme or a wildcard would let a script in the page reach any socket. Absent means none.
 */
const SOCKET_ORIGIN: RegExp = /^wss?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$/;

export function withDevWorkspaceSocket(csp: string, origin: string | undefined): string {
  if (origin === undefined) return csp;
  const port: number = Number(origin.slice(origin.lastIndexOf(':') + 1));
  if (!SOCKET_ORIGIN.test(origin) || port < 1 || port > 65535) {
    throw new Error(`DEV_WORKSPACE_SOCKET must be one ws:// or wss:// origin with a port (ws://127.0.0.1:4801), not ${JSON.stringify(origin)}`);
  }
  const directives: string[] = csp.split('; ');
  const at: number = directives.findIndex((d: string) => d.startsWith('connect-src '));
  if (at === -1) throw new Error('DEV_WORKSPACE_SOCKET: the policy has no connect-src to extend');
  directives[at] = `${directives[at]} ${origin}`;
  return directives.join('; ');
}
