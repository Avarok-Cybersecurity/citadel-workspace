//! VPN, as the page sees it (docs/plans/vpn/10-ui-ux.md): what this account chose, what the tunnel
//! is doing, what this agent can do, and which servers are offered. Views for the UI only: none
//! embeds a `Hello` body (this crate is always compiled; the VPN crate is not), and none holds a
//! physical network's address, name or resolver. The granted resolvers are allowed: the DNS row
//! shows them.
//!
//! Shapes only. The agent lane adds these to `InternalServiceRequest`/`InternalServiceResponse`,
//! the greeting field to `ServiceConnectionAccepted`, and the ts-rs derives (u64 as bigint), in
//! one commit with the regenerated bindings, since an exported type changes `TYPES_HASH`.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use uuid::Uuid;

pub use crate::vpn_status::{VpnFailureReason, VpnState, VpnStatus, VpnStopReason};

/// What this agent's VPN support is: the greeting's field. Absent (`None`) means the agent was
/// built without VPN.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VpnSupport {
    /// An in-page agent: no device here.
    NoDevice,
    /// The privileged helper is not installed, not approved, or out of step with the agent.
    NeedsHelper,
    Ready,
}

/// Which server handles the traffic.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VpnServerChoice {
    /// The pinned, then last-working, then fastest connected, then the admin's order (03 §3.9).
    Automatic,
    WorkspaceServer {
        cid: u64,
    },
    /// A person offering to this account. Never picked automatically.
    Person {
        cid: u64,
    },
}

/// A network, as `addr/prefix`. The agent checks it before storing.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct VpnNetwork {
    pub addr: IpAddr,
    pub prefix: u8,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub enum VpnSendThrough {
    All,
    OnlyNetworks(Vec<VpnNetwork>),
}

/// What the relay system can do today (08 §8.5).
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VpnPath {
    Automatic,
    DirectOnly,
    ThroughRelay { cid: u64 },
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VpnProfile {
    Balanced,
    MaxThroughput,
}

/// The consents this account gave on this device (03 §3.7): once per workspace, once per person.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct VpnConsents {
    /// `identity_digest` of each workspace server whose servers this account agreed to use.
    pub workspaces: Vec<[u8; 32]>,
    pub people: Vec<u64>,
}

/// Everything this account chose about VPN on this agent. No `Default`: an account that never
/// chose is given one explicitly by the agent.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct VpnSettings {
    pub enabled: bool,
    pub server: VpnServerChoice,
    pub send_through: VpnSendThrough,
    /// Reach devices on the local network.
    pub local_network: bool,
    /// Block internet if the VPN drops (the kill switch).
    pub block_when_dropped: bool,
    pub path: VpnPath,
    pub profile: VpnProfile,
    pub consents: VpnConsents,
}

/// Where an offered server comes from (03 §3.6).
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VpnServerSource {
    /// The workspace server's signed list.
    Workspace,
    /// A person's own `Hello`, naming this account.
    Person,
}

/// What an offered server keeps: the operator's own statement.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VpnRecords {
    Counts,
    Connections { days: u16 },
}

/// One row of "Handled by".
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct VpnOfferedServer {
    pub cid: u64,
    pub label: String,
    pub region: Option<String>,
    pub source: VpnServerSource,
    pub records: VpnRecords,
    pub online: bool,
}

/// What `GetVpnSettings` and `SetVpnSettings` answer, and what `VpnNotification` carries.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct VpnView {
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub settings: VpnSettings,
    pub status: VpnStatus,
    pub support: VpnSupport,
    pub offered: Vec<VpnOfferedServer>,
}

/// `GetVpnSettings`: carries `cid`, so the session ownership gate applies.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct GetVpnSettings {
    pub cid: u64,
    pub request_id: Uuid,
}

/// `SetVpnSettings`: the whole settings, replacing the stored ones.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct SetVpnSettings {
    pub cid: u64,
    pub request_id: Uuid,
    pub settings: VpnSettings,
}

/// The failure answer to either request.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct VpnFailure {
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub reason: VpnFailureReason,
}
