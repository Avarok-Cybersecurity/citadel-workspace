/**
 * Our relays' WebTransport edges (`https://*.wt.avarok.net`), which the in-page agent measures and
 * later moves its session onto, in connect-src only when switched on (`WT_EDGES`): the switch the
 * hosted Worker reads as WT_ROUTES (deploy/tenant-worker/control/wt) and nginx as `${WT_EDGES}`.
 * Placed where they place it, after the workspace sockets, so the three policies stay one.
 *
 * Exactly `https://*.<domain>` with two labels at least: never a bare scheme or a bare wildcard.
 */
const EDGES: RegExp = /^https:\/\/\*\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const AFTER: string = 'https://cloudflareinsights.com';

export function withWtEdges(csp: string, edges: string | undefined): string {
  if (edges === undefined || edges === '') return csp;
  if (!EDGES.test(edges)) throw new Error(`WT_EDGES must be https://*.<domain> (https://*.wt.avarok.net), not ${JSON.stringify(edges)}`);
  const directives: string[] = csp.split('; ');
  const at: number = directives.findIndex((d: string) => d.startsWith('connect-src '));
  if (at === -1 || !directives[at].split(' ').includes(AFTER)) throw new Error('WT_EDGES: the policy has no connect-src naming ' + AFTER);
  directives[at] = directives[at].replace(` ${AFTER}`, ` ${edges} ${AFTER}`);
  return directives.join('; ');
}
