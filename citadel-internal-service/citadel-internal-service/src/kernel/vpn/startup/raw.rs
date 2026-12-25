//! The start-up file as written: TOML, every key required unless marked, unknown keys refused.
//! deploy/turn/render-vpn-proof.mjs `startupToml()` is the one writer.

use citadel_sdk::vpn::exit_config::ExitSection;
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawFile {
    pub(super) version: u32,
    pub(super) account: RawAccount,
    pub(super) peers: RawPeers,
    pub(super) client: Option<RawClient>,
    pub(super) exit: Option<ExitSection>,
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
    pub(super) accept: Option<Vec<String>>,
    pub(super) workspace: Option<RawWorkspace>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawWorkspace {
    pub(super) restate_every_secs: u64,
    pub(super) verdict_good_for_secs: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawClient {
    pub(super) exit: String,
    pub(super) send_through: Vec<String>,
    pub(super) local_network: bool,
    pub(super) on_agent_gone: RawOnAgentGone,
    pub(super) profile: RawProfile,
    pub(super) path: RawPath,
    pub(super) helper_socket: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawOnAgentGone {
    Hold,
    Restore,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum RawPath {
    Automatic,
    DirectOnly,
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
