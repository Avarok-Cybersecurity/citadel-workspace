//! The menu-bar app's view of the agent's network: what it has sent and received, and whether it
//! volunteers. Asked for on the notice plane, with the app's launch token, so only the app this
//! agent was started by can read it or change Volunteer Mode from outside a session's windows.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Bytes sent and received since the agent started. Only ever grows while it runs.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct TrafficBytes {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub sent: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub received: u64,
}

/// The answer to `NoticeNetworkUsage` and `NoticeSetVolunteering`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NetworkUsage {
    /// 0: the agent's, not one session's.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// This agent's own traffic: its sessions' client-server and peer-to-peer packets.
    pub personal: TrafficBytes,
    /// What it forwarded as a volunteer between two other members.
    pub relay: TrafficBytes,
    /// Accounts signed in on this agent: Volunteer Mode is each one's, so only these can change.
    pub signed_in: u32,
    /// How many of them volunteer.
    pub volunteering: u32,
}
