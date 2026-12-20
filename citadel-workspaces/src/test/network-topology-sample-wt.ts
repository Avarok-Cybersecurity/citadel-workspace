/**
 * The sample network with relay 1 running a WebTransport edge, as the agent reports it after it
 * connected over WebSocket and measured the WebTransport path the workspace server assigned it:
 * the relay names its WT edge's state, and two C2S hops (you → relay over WebTransport, relay →
 * server over the edge's WebSocket, both in the edge's state) carry that path's figures. Relay 1
 * also keeps its TURN edge from you, so the pair has two edges, as the agent sends them. For tests and the harness only.
 */
import type { LinkWeight } from 'citadel-internal-service-wasm-client';
import type { WebTransportState } from '@/lib/network-path/model';
import type { WireNode, WireTopology } from '@/lib/network-path/wire';
import { DOWN, sampleLinks, sampleTopology, SPEC, W, type Link, type LinkAttrs, type SampleExtras } from './network-topology-sample';

/** The relay with the edge (the sample's relay 1), placed and addressed as deploy/turn/inventory.json has turn1. */
export const WT_RELAY_ID: string = 'txe';
export const WT_RELAY_LABEL: string = SPEC[WT_RELAY_ID].label;
export const WT_RELAY_ADDRESS: string = 'turn1.avarok.net';
const WT_RELAY_PLACE: Readonly<{ region: string; country: string }> = { region: 'US East', country: 'US' };

const C2S = (transport: LinkAttrs['transport'], state: LinkAttrs['state']): LinkAttrs => ({ transport, path_kind: 'c2s', state, in_use_by: state === 'active' ? ['c2s'] : [], routes: [] });

/** The WT path's two hops in the state the relay's edge is in; its figures only once measured. */
export function webTransportLinks(state: WebTransportState): Link[] {
  const edge: LinkAttrs['state'] = state === 'active' ? 'active' : state === 'unreachable' ? 'failed' : state === 'probing' ? 'candidate' : 'standby';
  const first: LinkWeight = state === 'unreachable' || state === 'probing' ? DOWN : W(24, 3, 0.4, 0, 'free');
  return [
    ['me', WT_RELAY_ID, { ...first, throughput_kbps: null }, C2S('web_transport', edge)],
    [WT_RELAY_ID, 'srv', { ...W(9, 1, 0, 0, 'free'), throughput_kbps: null, source: 'derived' }, C2S('c2s_web_socket', edge)],
  ];
}

/** The sample's links with relay 1's WT path added; with `active`, the session runs over it instead of the WebSocket. */
export function sampleLinksWithWebTransport(state: WebTransportState): Link[] {
  const base: Link[] = sampleLinks().map((l: Link): Link => (state === 'active' && l[0] === 'me' && l[1] === 'srv' ? [l[0], l[1], l[2], { ...l[3], state: 'standby', in_use_by: [] }] : l));
  return [...base, ...webTransportLinks(state)];
}

/** A snapshot whose relay 1 names its WT edge (and its relay address and country, as our pool does). */
export function sampleTopologyWithWebTransport(seq: bigint, timestamp: number, state: WebTransportState, extras: SampleExtras = {}): WireTopology {
  const t: WireTopology = sampleTopology(seq, timestamp, sampleLinksWithWebTransport(state), extras);
  const relay = (n: WireNode): WireNode =>
    n.label !== WT_RELAY_LABEL ? n : {
      ...n, ...WT_RELAY_PLACE, relay_address: WT_RELAY_ADDRESS,
      web_transport: { state },
    };
  return { ...t, nodes: t.nodes.map(relay) };
}
