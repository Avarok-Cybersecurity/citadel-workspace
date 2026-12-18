/**
 * A relay's WebTransport edge, as the agent reports it on the relay's node (`web_transport`).
 *
 * The agent connects over WebSocket first and then measures a WebTransport path through the relay
 * the workspace server chose for it; until the session can move (reattach v3) that path is only a
 * standby. The edge carries its state only: the relay's address is `relay_address`, the one field
 * an address may be in. Read only on a relay, and a state this version does not know is no edge
 * (null), never a guessed one.
 */
import type { WebTransportCapability, WebTransportState } from 'citadel-internal-service-wasm-client';
import type { WireNode } from './wire';

export type { WebTransportCapability, WebTransportState };

const STATES: Readonly<Record<WebTransportState, true>> = { probing: true, standby: true, unreachable: true, active: true };

const isState = (v: unknown): v is WebTransportState => typeof v === 'string' && v in STATES;

/** The relay's WebTransport edge; null for every node that reports none, and for any other kind. */
export function webTransportOf(n: WireNode): WebTransportCapability | null {
  if (n.kind !== 'transformer' && n.kind !== 'turn_relay') return null;
  const state: unknown = n.web_transport?.state;
  return isState(state) ? { state } : null;
}
