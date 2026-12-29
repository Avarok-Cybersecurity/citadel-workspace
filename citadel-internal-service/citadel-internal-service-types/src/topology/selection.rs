//! Which path carries each peer's traffic, per traffic class, and the requests that pin it.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

use super::{Coordinate, LinkWeight, LiveNetworkTopology};

/// A kind of path between two peers: the SDK's `RankedPath`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum PathCategory {
    Direct,
    Volunteer,
    /// One of our own relays.
    OwnedRelay,
    CloudflareTurn,
    ServerRelay,
}

/// What the traffic needs from its path: the SDK's `TrafficClass`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum TrafficClassReport {
    /// Messaging, control, files.
    Reliable,
    /// Call audio and video.
    Unreliable,
}

/// Why the selection is what it is.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum SelectionReason {
    /// The first path the connection settled on.
    Initial,
    /// The previous path failed.
    Failed,
    /// The previous path stayed below its class's quality floor.
    BelowFloor,
    /// The previous path was taken out of service (a relay shutting down, a cap, a policy).
    Drained,
    /// Opportunistic: a better path, by the switching margins.
    Upgrade,
    /// The user pinned this path.
    Pinned,
    /// The user returned the class to automatic selection.
    Unpinned,
}

/// Something the user should know about a selection.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum PathWarning {
    /// The pinned path does not work (`PathSelection::overridden`: whether it was left).
    PinnedPathFailing,
    /// The pinned path is below its class's floor; it is kept because it is pinned.
    PinnedPathBelowFloor,
    /// The path needs replacing and no other path works.
    NoWorkingAlternative,
    /// The route through a volunteer waits for the peer to want it too.
    WaitingForPeer,
}

/// The path one class of a peer's traffic takes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PathSelection {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// The peer's node in the latest topology.
    pub peer: Coordinate,
    pub traffic_class: TrafficClassReport,
    pub category: PathCategory,
    /// The nodes the path crosses, from this device to the peer, both included.
    pub hops: Vec<Coordinate>,
    /// Whether the user pinned a path for the class (Manual): `category` when that path is in use.
    pub pinned: bool,
    pub reason: SelectionReason,
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub warning: Option<PathWarning>,
    /// The path the user pinned. Absent without a pin, and from an agent before 0.15.43.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub pinned_path: Option<PathCategory>,
    /// Whether the pinned path has failed too long and automatic selection chooses until it is
    /// back. Absent from an agent before 0.15.43, which stays on a failed pin.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub overridden: Option<bool>,
}

/// The session's topology changed. Unsolicited: route it by `cid`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NetworkTopologyNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub topology: LiveNetworkTopology<LinkWeight>,
    /// Always `None`: not an answer to a request.
    pub request_id: Option<Uuid>,
}

/// A peer's selection for one class changed. Unsolicited: route it by `cid`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PathSelectionNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub selection: PathSelection,
    /// Always `None`: not an answer to a request.
    pub request_id: Option<Uuid>,
}

/// The answer to `GetNetworkTopology`: the latest snapshot and every current selection.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct GetNetworkTopologySuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub topology: LiveNetworkTopology<LinkWeight>,
    pub selections: Vec<PathSelection>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct GetNetworkTopologyFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

/// The pin is held until unpinned or the session ends: `path` is preferred for this peer's
/// `traffic_class`. It gives up no route that works, and is left while it stays broken.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PinPathSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub traffic_class: TrafficClassReport,
    pub path: PathCategory,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PinPathFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

/// The class is back on automatic selection, which keeps the current path while it works.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct UnpinPathSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub traffic_class: TrafficClassReport,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct UnpinPathFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[cfg(test)]
#[path = "selection_tests.rs"]
mod tests;
