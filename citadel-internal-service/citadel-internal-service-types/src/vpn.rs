//! VPN, as the page sees it (docs/plans/vpn/10-ui-ux.md): what this account chose, what the tunnel
//! is doing, what this agent can do, and which servers are offered. Views for the UI only: none
//! embeds a `Hello` body (this crate is always compiled; the VPN crate is not), and none holds a
//! physical network's address, name or resolver. The granted resolvers are allowed: the DNS row
//! shows them.
//!
//! The requests are `InternalServiceRequest::{GetVpnSettings, SetVpnSettings}`; the answers
//! `InternalServiceResponse::{VpnSettings, VpnSettingsFailure}`, and `VpnNotification` when the
//! tunnel changes; the greeting's field is `ServiceConnectionAccepted::vpn`.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

pub use crate::vpn_status::{VpnFailureReason, VpnState, VpnStatus, VpnStopReason};

/// What this agent's VPN support is: the greeting's field. Absent (`None`) means the agent was
/// built without VPN.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnSupport {
    /// An in-page agent: no device here.
    NoDevice,
    /// The privileged helper is not installed, or not approved yet.
    NeedsHelper,
    /// The helper speaks an older or newer protocol than this agent: "Update VPN support".
    HelperOutdated {
        helper: u16,
        agent: u16,
    },
    Ready,
}

/// Which server handles the traffic.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnServerChoice {
    /// The pinned, then last-working, then fastest connected, then the admin's order (03 §3.9).
    Automatic,
    WorkspaceServer {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// A person offering to this account. Never picked automatically.
    Person {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
}

/// A network, as `addr/prefix`. The agent checks it before storing.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnNetwork {
    #[cfg_attr(feature = "typescript", ts(type = "string"))]
    pub addr: IpAddr,
    pub prefix: u8,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnSendThrough {
    All,
    OnlyNetworks(Vec<VpnNetwork>),
}

/// What the relay system can do today (08 §8.5).
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnPath {
    Automatic,
    DirectOnly,
    ThroughRelay {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnProfile {
    Balanced,
    MaxThroughput,
}

/// The consents this account gave on this device (03 §3.7): once per workspace, once per person.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnConsents {
    /// `identity_digest` of each workspace server whose servers this account agreed to use.
    #[cfg_attr(feature = "typescript", ts(type = "Array<Array<number>>"))]
    pub workspaces: Vec<[u8; 32]>,
    #[cfg_attr(feature = "typescript", ts(type = "Array<bigint>"))]
    pub people: Vec<u64>,
}

/// Everything this account chose about VPN on this agent. No `Default`: an account that never
/// chose is given [`VpnSettings::unchosen`] explicitly by the agent.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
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

impl VpnSettings {
    /// What an account that never chose has: off; when turned on, the automatic server for all
    /// traffic, the kill switch on (decision 7), the automatic path, and Balanced (decision 12).
    pub fn unchosen() -> Self {
        Self {
            enabled: false,
            server: VpnServerChoice::Automatic,
            send_through: VpnSendThrough::All,
            local_network: false,
            block_when_dropped: true,
            path: VpnPath::Automatic,
            profile: VpnProfile::Balanced,
            consents: VpnConsents {
                workspaces: Vec::new(),
                people: Vec::new(),
            },
        }
    }
}

/// Where an offered server comes from (03 §3.6).
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnServerSource {
    /// The workspace server's signed list.
    Workspace,
    /// A person's own `Hello`, naming this account.
    Person,
}

/// What an offered server keeps: the operator's own statement.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnRecords {
    Counts,
    Connections { days: u16 },
}

/// One row of "Handled by".
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnOfferedServer {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub label: String,
    pub region: Option<String>,
    pub source: VpnServerSource,
    pub records: VpnRecords,
    pub online: bool,
}

/// What `GetVpnSettings` and `SetVpnSettings` answer, and what `VpnNotification` carries.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnView {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub settings: VpnSettings,
    pub status: VpnStatus,
    pub support: VpnSupport,
    pub offered: Vec<VpnOfferedServer>,
}

/// The failure answer to either request.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub reason: VpnFailureReason,
}
