//! The graph: nodes keyed by coordinate, directed weighted edges between them.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

use super::{EdgeMetadata, NodeMetadata};

/// A node's key and layout position (DESIGN.md §2.6). Unique within a snapshot and stable for a
/// node across snapshots. `z` is the hop depth from this device (0 for it); `(x, y)` is a
/// deterministic position on a 65 536² grid with this device at the centre, from a salt that is
/// random per agent run, so it carries no identity across runs.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct Coordinate {
    pub x: u16,
    pub y: u16,
    pub z: u16,
}

/// One session's view of the network, with this device as `my_node`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LiveNetworkTopology<W> {
    /// [`super::TOPOLOGY_SCHEMA_VERSION`].
    pub schema_version: u16,
    /// Which run of the agent wrote this snapshot: drawn at random each time the agent starts.
    /// `seq` orders snapshots of one run only, since a restarted agent counts from 1 again.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub agent_instance: u64,
    /// Monotonic within one `agent_instance`: a snapshot of the same run with a `seq` at or below
    /// the last one seen is older.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub seq: u64,
    pub my_node: NetworkTopologicalNode<W>,
    /// Every node except `my_node`.
    pub nodes: Vec<NetworkTopologicalNode<W>>,
    /// Unix milliseconds when the snapshot was taken.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub timestamp: i64,
    /// Peers left out to bound the snapshot (DESIGN.md §4.5), counted here.
    pub omitted_peers: u32,
    /// The policy this session's selection follows; `None` until a peer connection's selection
    /// has started (the node states it to each connection).
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub policy: Option<super::PathPolicyReport>,
}

/// A node, its edges, and what is known of it. On the wire its coordinate and its metadata are
/// flattened into the node object (`{x, y, z, inbound_edges, outbound_edges, kind, label, ...}`);
/// `node_wire` writes that shape so it also crosses the agent's bincode TCP codec and
/// serde-wasm-bindgen, neither of which takes `#[serde(flatten)]`.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NetworkTopologicalNode<W> {
    #[cfg_attr(feature = "typescript", ts(flatten))]
    pub point: Coordinate,
    /// Always empty on the wire (owner decision 6): the UI derives it from `outbound_edges`.
    pub inbound_edges: Vec<NetworkEdge<W>>,
    pub outbound_edges: Vec<NetworkEdge<W>>,
    #[cfg_attr(feature = "typescript", ts(flatten))]
    pub metadata: NodeMetadata,
}

/// A directed edge: traffic from `from_point` to `to_point`. Each direction is its own edge.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NetworkEdge<W> {
    pub from_point: Coordinate,
    pub to_point: Coordinate,
    pub weight: W,
    pub edge_attributes: EdgeMetadata,
}
