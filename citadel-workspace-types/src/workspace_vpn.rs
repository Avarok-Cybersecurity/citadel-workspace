//! Workspace settings → Network → VPN servers (docs/plans/vpn/10 §10.9, 03 §3.4): which nodes
//! the workspace server advertises to members as VPN servers, in what order, and whether VPN
//! traffic may cross Citadel's relays when nothing else connects (decision 8).
//!
//! Reading and changing the policy needs `Permission::ManageNetwork`. Who is shown the advertised
//! list is `Permission::UseVpn`; guests never are.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::workspace_vpn_records::{VpnLendingStart, VpnOwnServer, VpnServerKeeps};

/// The most nodes one workspace may advertise.
pub const MAX_ADVERTISED_VPN_SERVERS: usize = 32;

/// What a VPN server says it keeps: the operator's own statement (03 §3.3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum VpnServerRecords {
    Counts,
    Connections { days: u16 },
}

/// One node of the workspace whose own `Hello` says it is a VPN server: a row of the card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VpnServerCandidate {
    #[ts(type = "bigint")]
    pub cid: u64,
    /// The label the node gives itself.
    pub label: String,
    /// Who runs it: the member account the node signs in as.
    pub operator: String,
    /// The operator's own statement of where it is; `None` when not stated (never a guess).
    pub region: Option<String>,
    pub keeps: VpnServerKeeps,
    pub online: bool,
}

/// The admin's policy, as it is saved whole.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VpnAdvertisePolicy {
    /// The advertised nodes, first preferred: the order is the last tie-break when a member's
    /// agent chooses (03 §3.9). A node not listed is not advertised: this list is the row's
    /// "Advertise to members" switch, and the only record of it.
    #[ts(type = "Array<bigint>")]
    pub advertised: Vec<u64>,
    /// "Allow VPN through Citadel relays when nothing else connects": off by default. Turns on
    /// the server relay's VPN class (its `PathPolicy`), which uses the plan's relay allowance.
    pub allow_citadel_relays: bool,
}

impl VpnAdvertisePolicy {
    /// What a workspace that never chose has: nothing advertised, the relays closed to VPN.
    pub fn unchosen() -> Self {
        Self {
            advertised: Vec::new(),
            allow_citadel_relays: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceVpnRequest {
    /// `ManageNetwork`: answered with `Policy`.
    GetPolicy,
    /// `ManageNetwork`: replaces the policy; answered with `Policy`.
    SetPolicy { policy: VpnAdvertisePolicy },
    /// `ManageNetwork`: whether servers that follow the workspace record the connections of
    /// members who made no choice of their own. Answered with `Policy`.
    SetRecordsDefault { on: bool },
    /// `UseVpn`: answered with `LendingStart`.
    GetLendingStart,
    /// `ManageNetwork`: answered with `LendingStart`.
    SetLendingStart { start: VpnLendingStart },
}

/// Why a `WorkspaceVpn` request was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceVpnRefusal {
    /// The account lacks the permission the request needs.
    Permission,
    /// An advertised cid is not a VPN server of this workspace, is listed twice, or the list is
    /// longer than `MAX_ADVERTISED_VPN_SERVERS`.
    Invalid,
    /// The server failed while answering. Logged on the server.
    Internal,
    /// The workspace's server was built without VPN: it neither advertises nor serves.
    NotBuilt,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceVpnResponse {
    Policy {
        policy: VpnAdvertisePolicy,
        /// Every node that says it is a VPN server, advertised or not, in the policy's order and
        /// then the rest.
        candidates: Vec<VpnServerCandidate>,
        /// A hosted workspace, whose own server cannot carry VPN traffic: the card says so and
        /// links the set-up guide.
        hosted: bool,
        /// The workspace has an enabled TURN server of its own: on a self-hosted server with no
        /// Citadel relays, the only relay "Allow VPN through Citadel relays" can open, so the card
        /// hides the switch when there is none.
        own_turn: bool,
        /// Whether servers that follow the workspace keep connection records by default.
        records_default: bool,
        /// The workspace's own server, where it is a VPN server.
        own_server: Option<VpnOwnServer>,
    },
    /// What a member's sharing card starts from; `None` where no admin set it.
    LendingStart { start: Option<VpnLendingStart> },
    Refused {
        refusal: WorkspaceVpnRefusal,
        reason: String,
    },
}

/// Why `policy` cannot be saved, or `Ok`: every advertised node is one of `candidates` (a node
/// that says it is a VPN server), none twice, at most `MAX_ADVERTISED_VPN_SERVERS`.
pub fn validate_vpn_policy(
    policy: &VpnAdvertisePolicy,
    candidates: &[VpnServerCandidate],
) -> Result<(), String> {
    if policy.advertised.len() > MAX_ADVERTISED_VPN_SERVERS {
        return Err(format!(
            "at most {MAX_ADVERTISED_VPN_SERVERS} VPN servers may be advertised"
        ));
    }
    for (i, cid) in policy.advertised.iter().enumerate() {
        if policy.advertised[..i].contains(cid) {
            return Err(format!("server {cid} is listed twice"));
        }
        if !candidates.iter().any(|c| c.cid == *cid) {
            return Err(format!("{cid} is not a VPN server of this workspace"));
        }
    }
    Ok(())
}

/// The card's rows: the advertised nodes in the policy's order, then the rest as given.
pub fn vpn_candidate_rows(
    policy: &VpnAdvertisePolicy,
    mut candidates: Vec<VpnServerCandidate>,
) -> Vec<VpnServerCandidate> {
    candidates.sort_by_key(|c| {
        policy
            .advertised
            .iter()
            .position(|cid| *cid == c.cid)
            .unwrap_or(usize::MAX)
    });
    candidates
}
