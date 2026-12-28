//! What is known of a node: its kind, a display label, and address-free facts.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

use super::PathCategory;

/// A node's metadata. Flattened beside the node's coordinate on the wire, so no field may be
/// named `x`, `y`, `z`, `inbound_edges` or `outbound_edges`. Only a relay names an address
/// (`relay_address`, `relay_ips`); a peer's or this device's never reaches any field.
///
/// Not exported on its own: it reaches TypeScript only flattened into `NetworkTopologicalNode`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
pub struct NodeMetadata {
    pub kind: NodeKind,
    /// A display name safe for the UI: a peer's username, "Workspace server", a relay's public
    /// label. Never a hostname or an address (a relay's is `relay_address`).
    pub label: String,
    /// The node's CID: this device and peers only.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub cid: Option<u64>,
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub platform: Option<NodePlatform>,
    /// The NAT in front of the node, without any address.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub nat: Option<NodeNatClass>,
    /// A one-word summary of `nat` for the UI.
    pub nat_behaviour: NatBehaviour,
    /// Operator-declared region: infrastructure nodes only, never a peer.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub region: Option<String>,
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub operator: Option<NodeOperator>,
    pub presence: NodePresence,
    /// A peer's connection path: peers only.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub peer_path: Option<PeerPathSummary>,
    /// A relay's country, ISO 3166-1 alpha-2 ("US"), as the entry that listed it declares it
    /// (deploy/turn/inventory.json, or the admin's server). `None` for an anycast relay, for an
    /// entry that gives none, and for every other kind: never guessed, never looked up.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub country: Option<String>,
    /// A relay's address as the entry that listed it gives it: the host of its TURN URL, a name
    /// or an IP. Relays only.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub relay_address: Option<String>,
    /// The IPv4 and IPv6 addresses the agent resolved `relay_address` to with the system
    /// resolver (an IP literal is its own). `None` while a lookup is pending or after one failed.
    /// Relays only.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub relay_ips: Option<Vec<String>>,
    /// A relay's WebTransport edge and how its measurement went: relays only, and only the
    /// relay the workspace server chose for this session.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub web_transport: Option<super::WebTransportCapability>,
}

/// What a node is.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NodeKind {
    /// This device.
    Me,
    Peer,
    /// The C2S server: the hosted tenant, or a native kernel.
    WorkspaceServer,
    /// A relay we operate (the coturn pool, `deploy/turn/inventory.json`).
    Transformer,
    /// A third-party TURN service (Cloudflare).
    TurnRelay,
    /// A member's device that relays for others (none exist yet).
    Volunteer,
    /// A hop known to exist that cannot be named.
    Unknown,
}

/// What a node runs on.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NodePlatform {
    NativeMacos,
    NativeLinux,
    NativeWindows,
    Browser,
    Hosted,
    RelayTurn,
}

/// `citadel_types::proto::NatClass`, for the UI: how the NAT translates, without addresses.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NodeNatClass {
    pub ip_translation: NodeIpTranslation,
    pub port_translation: NodePortTranslation,
    pub ipv6_enabled: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NodeIpTranslation {
    Identity,
    Constant,
    DeltaIndependentOffset,
    Unpredictable,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NodePortTranslation {
    Identity,
    DeltaConstantOffset,
    DeltaIndependentOffset,
    Unpredictable,
}

/// A summary of a NAT's mapping as observed (our STUN probe measures mapping, not filtering).
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NatBehaviour {
    /// No translation.
    Public,
    /// Endpoint-independent mapping.
    Cone,
    /// Mapping that changes per destination.
    Symmetric,
    Unknown,
}

impl NatBehaviour {
    /// The summary of `nat` (DESIGN.md §2.3); `Unknown` when nothing is known, and for the class
    /// the SDK gives a NAT it could not identify (unpredictable in both), which is no measurement.
    pub fn of(nat: Option<&NodeNatClass>) -> Self {
        use NodeIpTranslation as Ip;
        use NodePortTranslation as Port;
        let Some(nat) = nat else {
            return Self::Unknown;
        };
        match (nat.ip_translation, nat.port_translation) {
            // The SDK's class of a NAT nothing measured (a browser, a failed identification).
            (Ip::Unpredictable, Port::Unpredictable) => Self::Unknown,
            (Ip::Identity, Port::Identity) => Self::Public,
            (Ip::Unpredictable, _) => Self::Symmetric,
            (_, Port::Unpredictable | Port::DeltaIndependentOffset) => Self::Symmetric,
            (_, Port::Identity | Port::DeltaConstantOffset) => Self::Cone,
        }
    }
}

/// Who operates an infrastructure node.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NodeOperator {
    Avarok,
    ThirdParty,
    WorkspaceHost,
    SelfHosted,
}

/// Whether a node is reachable now.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NodePresence {
    Online,
    /// Known, but nothing measured it recently.
    Stale,
    Offline,
}

/// A peer's connection path, as the SDK reports it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerPathSummary {
    pub current: PathCategory,
    /// Whether a background attempt may still move the connection.
    pub upgrading: bool,
    /// On a TURN path, whether each peer relays through its own allocation.
    pub relayed_both: bool,
    /// The route's measured figures past each traffic class's floor (`LiveNetworkTopology::policy`).
    pub breaches: Vec<super::ClassBreaches>,
    /// What was measured of the route in use, end to end; what `breaches` judged. The edges it
    /// crosses state only their own share, and one shared with another peer's route may carry
    /// that route's. Absent while unmeasured, and from an agent of before it.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub measured: Option<super::LinkWeight>,
}
