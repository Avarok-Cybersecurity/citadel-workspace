//! VPN, as the page sees it (docs/plans/vpn/10-ui-ux.md): what this account chose, what the tunnel
//! is doing, what this agent can do, and which servers are offered. Views for the UI only: none
//! embeds a `Hello` body (this crate is always compiled; the VPN crate is not), and none holds a
//! physical network's address, name or resolver, but the granted resolvers.
//!
//! The requests are `InternalServiceRequest::{GetVpnSettings, SetVpnSettings, VpnAct}`; the answers
//! `InternalServiceResponse::{VpnSettings, VpnSettingsFailure}`, and `VpnNotification` when the
//! tunnel changes; the greeting's field is `ServiceConnectionAccepted::vpn`.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

pub use crate::vpn_act::{VpnAction, VpnFamilies};
pub use crate::vpn_live::{VpnCarrier, VpnLive};
pub use crate::vpn_own_traffic::{VpnAddressSeen, VpnOwnTraffic};
pub use crate::vpn_records::{
    VpnMyRecords, VpnRecords, VpnRecordsAgreed, VpnRecordsChoice, VpnRecordsStated,
};
pub use crate::vpn_status::{
    VpnFailureReason, VpnRetryReason, VpnState, VpnStatus, VpnStopReason, VpnTurnOffWait,
};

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
    /// Linux: only the agent the package installs may use VPN, and this is another copy of it.
    NeedsPackage,
    /// The helper speaks an older or newer protocol than this agent: "Update VPN support".
    HelperOutdated {
        helper: u16,
        agent: u16,
    },
    Ready,
    /// The helper serves one agent at a time, and another account's agent on this computer
    /// holds it.
    HelperInUse,
    /// The helper could not finish undoing an earlier tunnel and keeps trying (12, the failure
    /// table). "Try again" is a new status check.
    HelperRecoveryFailed {
        at: VpnStuck,
    },
}

/// What the helper could not put back, one for each thing it names (06 §6.6). Only `Rules` can
/// leave the internet blocked.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnStuck {
    /// The tunnel's device or an address on it.
    Device,
    Route,
    /// The DNS settings the tunnel replaced.
    Dns,
    /// Its own firewall rules: the internet may still be blocked until it can, or a restart.
    Rules,
    /// Its record of what to put back could not be read, written or cleared.
    Journal,
    /// A system tool the undo needs would not start, so nothing changed: no block is claimed.
    Tool,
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

/// Everything this account chose about VPN on this agent, saved whole by `SetVpnSettings`. No
/// `Default`: an account that never chose is given [`VpnSettings::unchosen`] explicitly by the
/// agent. Consents are not here: the agent writes them, through `VpnAct`, so a stale window
/// saving its settings cannot erase one (03 §3.7).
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
    /// Send Citadel's own traffic through the VPN too, but for what the tunnel runs over. `None`
    /// from a page that does not know of it: what is saved stays.
    pub include_citadel: Option<bool>,
}

impl VpnSettings {
    /// What an account that never chose has: off; when turned on, the automatic server for all but
    /// Citadel's own traffic, the kill switch (decision 7), the automatic path, Balanced (12).
    pub fn unchosen() -> Self {
        Self {
            enabled: false,
            server: VpnServerChoice::Automatic,
            send_through: VpnSendThrough::All,
            local_network: false,
            block_when_dropped: true,
            path: VpnPath::Automatic,
            profile: VpnProfile::Balanced,
            include_citadel: Some(false),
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
    /// What it would keep of this account, by the account's own choice.
    pub records: VpnRecords,
    pub states: VpnRecordsStated,
    /// The days to agree to first (`VpnAction::AgreeRecords`); `None`: nothing to agree to.
    pub records_due: Option<u16>,
    /// A person's row: the identity their computer proved.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional))]
    pub identity: Option<String>,
    pub online: bool,
    /// A person's row: this account agreed to use this person's server. Always false for a
    /// workspace row, whose agreement is `VpnView::workspace_agreed`.
    pub agreed: bool,
    /// A workspace row: not on the list this account agreed to. Never picked automatically until
    /// acknowledged (`VpnAction::AcknowledgeNewServer`; 11, threat 3).
    pub new_since_agreed: bool,
}

/// What `GetVpnSettings`, `SetVpnSettings` and `VpnAct` answer, and what `VpnNotification`
/// carries.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnView {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub settings: VpnSettings,
    pub records: VpnMyRecords,
    pub status: VpnStatus,
    pub support: VpnSupport,
    pub offered: Vec<VpnOfferedServer>,
    /// This account agreed to use the servers of this session's workspace, as the agent pinned
    /// its identity.
    pub workspace_agreed: bool,
    /// Which address families the tunnel carries, once one is up; `None` when none is.
    pub families: Option<VpnFamilies>,
    /// The command that turns the VPN off without this agent, where the system has one. An older
    /// agent says nothing of it.
    #[serde(default)]
    pub turn_off_command: Option<String>,
    /// The VPN was turned off and that is on no disk: it may be on again once the agent restarts.
    #[serde(default)]
    pub may_come_back: bool,
    /// What becomes of Citadel's own traffic. An older agent says nothing of it.
    #[serde(default)]
    pub own_traffic: Option<VpnOwnTraffic>,
}

/// The failure answer to any of the three requests.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub reason: VpnFailureReason,
}
