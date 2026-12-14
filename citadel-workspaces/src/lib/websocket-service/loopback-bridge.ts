/**
 * BRIDGE: the installed agent's old address, `wss://local.avarok.net:12345`, tried after
 * WebTransport to `https://127.0.0.1:12345` so an agent released before WebTransport (0.15.22 and
 * earlier) is still reached. It needs the shared certificate whose private key ships in every
 * agent, which is why it is going.
 *
 * Removal, one commit: delete this file and its test, its one call in core.ts, the
 * `citadel-loopback-bridge` meta in index.html, and LOOPBACK_BRIDGE_ORIGIN wherever the hosting
 * builds the page and its CSP (grep the name). Nothing else reads it.
 */
import type { AgentEndpoint } from './resolve-url';

export const LOOPBACK_BRIDGE_META: string = 'citadel-loopback-bridge';

/** A bare `wss://host:port`: no path, no query, no userinfo. Anything else is ignored. */
const BRIDGE_ORIGIN_SHAPE: RegExp = /^wss:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$/;

/** The bridge's address as the hosting published it, or none when it is unset or malformed. */
export function readLoopbackBridge(
  doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null },
): readonly AgentEndpoint[] {
  const content: string = (doc.querySelector(`meta[name="${LOOPBACK_BRIDGE_META}"]`)?.getAttribute('content') ?? '').trim();
  return BRIDGE_ORIGIN_SHAPE.test(content) ? [{ id: 'installed-agent-bridge', kind: 'websocket', url: content }] : [];
}
