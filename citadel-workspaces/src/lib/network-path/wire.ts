/**
 * The agent's topology wire, as generated from its Rust definitions (feat/topology-p1). Only
 * graph.ts (the adapter), store.ts and wiring.ts read these; everything else reads model.ts.
 *
 * `Option::None` arrives as undefined through the in-page agent and as null through the JSON
 * socket (the generated `?: T | null`), so every reader accepts both.
 */
import type { LinkWeight, LiveNetworkTopology, NetworkEdge, NetworkTopologicalNode, PathSelection } from 'citadel-internal-service-wasm-client';

export type WireTopology = LiveNetworkTopology<LinkWeight>;
export type WireNode = NetworkTopologicalNode<LinkWeight>;
export type WireEdge = NetworkEdge<LinkWeight>;
export type WireSelection = PathSelection;
