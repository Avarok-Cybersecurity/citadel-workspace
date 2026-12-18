/**
 * A relay's WebTransport edge, as the agent reports it on the relay's node (`web_transport`).
 *
 * The agent connects over WebSocket first and then measures a WebTransport path through the relay
 * the workspace server chose for it; until the session can move (reattach v3) that path is only a
 * standby. Read here, narrowly, because the field is newer than some generated bindings: a node
 * without it, or with a shape this version does not know, has no WebTransport edge (null), never
 * a guessed one.
 */
import type { WireNode } from './wire';

export type WebTransportState = 'probing' | 'standby' | 'unreachable' | 'active';

export interface WebTransportCapability {
  state: WebTransportState;
  /** The edge's own name (`turn1.wt.avarok.net`): a relay's address, never a peer's. */
  host: string;
}

const STATES: Readonly<Record<WebTransportState, true>> = { probing: true, standby: true, unreachable: true, active: true };

const isState = (v: unknown): v is WebTransportState => typeof v === 'string' && v in STATES;

/** The relay's WebTransport edge; null for every node that reports none, and for any other kind. */
export function webTransportOf(n: WireNode): WebTransportCapability | null {
  if (n.kind !== 'transformer' && n.kind !== 'turn_relay') return null;
  const raw: unknown = (n as WireNode & { web_transport?: unknown }).web_transport;
  if (typeof raw !== 'object' || raw === null) return null;
  const { state, host } = raw as { state?: unknown; host?: unknown };
  if (!isState(state) || typeof host !== 'string' || host === '') return null;
  return { state, host };
}
