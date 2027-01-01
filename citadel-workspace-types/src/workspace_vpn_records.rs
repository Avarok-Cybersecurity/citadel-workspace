//! Connection records and lending, as the workspace's admins set them (docs/plans/vpn/
//! 19-connection-records.md §19.5): the default for the servers that follow it, what each server
//! says of its own, and what a member's sharing card starts from.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::workspace_vpn::VpnServerRecords;

/// Why a server cannot write its connection records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum VpnServerCannotWriteWhy {
    /// The disk does not take them.
    Disk,
    /// They reached the size its configuration allows.
    Full { most_mb: u32 },
}

/// Records a server cannot write now: it refuses connections that would be recorded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VpnServerCannotWrite {
    #[ts(type = "bigint")]
    pub since_utc_ms: u64,
    pub why: VpnServerCannotWriteWhy,
    /// How many connections it ended. Never whose.
    pub ended: u32,
}

/// What a server says of connection records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VpnServerKeeps {
    /// What it keeps of a member who made no choice of their own.
    pub by_default: VpnServerRecords,
    /// How long it keeps the connections of a member who turned records on.
    pub days: u16,
    /// Whether the default is the workspace's setting; `false`: its own configuration's.
    pub follows_workspace: bool,
    pub cannot_write: Option<VpnServerCannotWrite>,
}

/// The workspace's own server, where it is a VPN server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VpnOwnServer {
    pub label: String,
    pub keeps: VpnServerKeeps,
}

/// Whom a member's sharing card has chosen when it is first opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum VpnLendingStartTo {
    Everybody,
    NobodyChosen,
}

/// What a member's sharing card starts from, before the member ever saved it. It lends nothing
/// and changes nothing that was saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VpnLendingStart {
    pub to: VpnLendingStartTo,
    pub total_kbps: u32,
    pub per_person_kbps: u32,
    pub records_on: bool,
    pub records_days: u16,
    pub records_most_mb: u32,
}

/// Why `start` cannot be saved, or `Ok`: the rules a member's own offer is held to.
pub fn validate_vpn_lending_start(start: &VpnLendingStart) -> Result<(), String> {
    if start.per_person_kbps == 0 || start.per_person_kbps > start.total_kbps {
        return Err("one person's limit must be above 0 and at most the limit for all".into());
    }
    if !(1..=365).contains(&start.records_days) {
        return Err("records are kept from 1 to 365 days".into());
    }
    if start.records_most_mb == 0 {
        return Err("records need at least 1 MB of disk".into());
    }
    Ok(())
}
