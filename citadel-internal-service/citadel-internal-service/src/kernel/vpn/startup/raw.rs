//! The start-up file as written: TOML, every key required unless marked, unknown keys refused.
//! deploy/turn/render-vpn-proof.mjs `startupToml()` is the one writer.

use serde::Deserialize;
use std::path::PathBuf;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawFile {
    pub(super) version: u32,
    pub(super) account: RawAccount,
    pub(super) peers: RawPeers,
    pub(super) client: Option<RawClient>,
    pub(super) exit: Option<RawExit>,
    pub(super) relay: Option<RawRelay>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawAccount {
    pub(super) server: String,
    pub(super) username: String,
    pub(super) password_file: PathBuf,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawPeers {
    pub(super) accept: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawClient {
    pub(super) exit: String,
    pub(super) send_through: Vec<String>,
    pub(super) local_network: bool,
    pub(super) on_agent_gone: RawOnAgentGone,
    pub(super) helper_socket: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawOnAgentGone {
    Hold,
    Restore,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawExit {
    pub(super) label: String,
    /// The operator's own statement, or absent; never guessed.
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
    pub(super) new_connections_per_second: u32,
    pub(super) tracked_connections: u32,
    /// "any", or "first-last".
    pub(super) masquerade_ports: String,
    pub(super) bandwidth_kbps_total: RawBound,
    pub(super) bandwidth_kbps_per_peer: RawBound,
    pub(super) records: RawRecords,
    pub(super) profile: RawProfile,
    pub(super) nft: PathBuf,
}

/// Kilobits a second, or "unlimited".
#[derive(Deserialize)]
#[serde(untagged)]
pub(super) enum RawBound {
    AtMost(u32),
    Word(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawRecords {
    Counts,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawProfile {
    Balanced,
    MaxThroughput,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawRelay {
    pub(super) vpn_relay: bool,
}
