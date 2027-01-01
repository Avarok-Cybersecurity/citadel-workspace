//! The section as written. Every key required; an unknown key is refused.

use serde::Deserialize;
use std::path::PathBuf;

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct ExitSection {
    pub(super) label: String,
    pub(super) region: Option<String>,
    pub(super) device: String,
    pub(super) uplink: String,
    /// A CIDR, or "none".
    pub(super) v4_pool: String,
    /// A CIDR, or "none".
    pub(super) v6_prefix: String,
    pub(super) resolvers: Vec<String>,
    pub(super) block_private_destinations: bool,
    pub(super) block_outgoing_mail: bool,
    pub(super) blocked_ports: Vec<u16>,
    /// For each client, and for all of them together.
    pub(super) new_connections_per_second: u32,
    pub(super) new_connections_per_second_total: u32,
    pub(super) tracked_connections: u32,
    pub(super) tracked_connections_total: u32,
    /// "any", or "first-last".
    pub(super) masquerade_ports: String,
    pub(super) bandwidth_kbps_total: RawBound,
    pub(super) bandwidth_kbps_per_peer: RawBound,
    pub(super) records: RawRecords,
    pub(super) records_days: u16,
    pub(super) records_most_mb: u32,
    pub(super) profile: RawProfile,
    pub(super) offload: RawOffload,
    pub(super) nft: PathBuf,
}

/// Kilobits a second, or "unlimited".
#[derive(Deserialize, Debug)]
#[serde(untagged)]
pub(super) enum RawBound {
    AtMost(u32),
    Word(String),
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawRecords {
    Workspace,
    On,
    Off,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawOffload {
    On,
    Off,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawProfile {
    Balanced,
    MaxThroughput,
}
