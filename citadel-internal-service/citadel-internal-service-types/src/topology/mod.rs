//! The live network topology the agent reports to the UI, and the path chosen for each peer.
//!
//! The shape is the owner's (docs/plans/network-topology/DESIGN.md §2.2): a node per party this
//! session reaches or could reach, keyed by a stable [`Coordinate`], each with its edges and its
//! metadata flattened beside the coordinate on the wire. Owner decision 6: each edge is sent
//! once, in its source's `outbound_edges`; `inbound_edges` is always empty and the UI derives it.
//!
//! Address-free by construction: no type here holds an IP, a port or a hostname. NAT facts are
//! the address-free [`NodeNatClass`], never the wire crate's `NatType`.

mod edge;
mod graph;
mod node;
mod node_wire;
mod policy;
mod selection;
mod web_transport;
mod weight;

pub use edge::{
    ByteCount, EdgeMetadata, EdgePathKind, EdgeState, EdgeTransport, HopSecurity, OperatorView,
    RouteHop, UsageClass,
};
pub use graph::{Coordinate, LiveNetworkTopology, NetworkEdge, NetworkTopologicalNode};
pub use node::{
    NatBehaviour, NodeIpTranslation, NodeKind, NodeMetadata, NodeNatClass, NodeOperator,
    NodePlatform, NodePortTranslation, NodePresence, PeerPathSummary,
};
pub use policy::{
    ClassBreaches, ClassPolicyReport, FloorBreachReport, FloorReport, PathPolicyReport,
};
pub use selection::{
    GetNetworkTopologyFailure, GetNetworkTopologySuccess, NetworkTopologyNotification,
    PathCategory, PathSelection, PathSelectionNotification, PathWarning, PinPathFailure,
    PinPathSuccess, SelectionReason, TrafficClassReport, UnpinPathFailure, UnpinPathSuccess,
};
pub use web_transport::{WebTransportCapability, WebTransportState};
pub use weight::{Cost, CostClass, LinkWeight, WeightSource};

/// The version of this shape. Bumped when a field changes meaning; the UI refuses snapshots of
/// a schema it does not know rather than misread them.
pub const TOPOLOGY_SCHEMA_VERSION: u16 = 1;

#[cfg(test)]
mod node_tests;
#[cfg(test)]
mod wire_address_tests;
#[cfg(test)]
mod wire_tests;
