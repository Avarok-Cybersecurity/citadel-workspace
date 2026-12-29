//! The unattended start-up file (`--vpn-startup`): an account the agent signs in to by itself,
//! the peers it accepts, and the one role it takes, a client of an exit or an exit. Parsing and
//! checking are pure; reading the file and the password is the binary's.

mod check;
mod password;
mod raw;

pub use super::unattended::{
    Ended, ExitClient, ExitEgress, MachineExit, ReadyExit, Then, UnattendedVpn,
};
pub use password::{password, password_file_is_private, PasswordError};

use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};
use citadel_sdk::vpn::citadel_vpn::ClientChoices;
pub use citadel_sdk::vpn::exit_config::{ExitConfigError, ExitRole};
use std::path::PathBuf;

/// The only version this agent reads.
pub const STARTUP_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq)]
pub struct Startup {
    pub account: Account,
    /// Whose peer requests are accepted.
    pub peers: Peers,
    pub role: Role,
    /// Whether this node forwards other members' VPN; absent leaves its volunteer choice alone.
    pub vpn_relay: Option<bool>,
}

/// Whose peer requests are accepted, and so whom an exit serves (07 §7.10).
#[derive(Debug, Clone, PartialEq)]
pub enum Peers {
    /// These usernames: the operator's own list, never checked with the server.
    Named(Vec<String>),
    /// Every member the workspace server says holds Use VPN now. Only an exit's audience.
    Workspace(WorkspaceChecks),
}

/// A workspace audience's one time, required in the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorkspaceChecks {
    /// How often the accounts are named to the server again, bounding a change the exit missed.
    pub restate_every: std::time::Duration,
}

impl WorkspaceChecks {
    /// How long a verdict stays good without the server answering: until two namings have gone
    /// unanswered (07 §7.10). Derived, never a field.
    pub fn good_for(&self) -> std::time::Duration {
        self.restate_every * 2
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub server: String,
    pub username: String,
    /// Read by the binary, which refuses one others can read.
    pub password_file: PathBuf,
}

#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::large_enum_variant)]
pub enum Role {
    Client(ClientRole),
    Exit(ExitRole),
    /// Only `[relay]`: it forwards, and has no tunnel of its own.
    RelayOnly,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClientRole {
    /// The exit's username: a peer this account is registered to.
    pub exit: String,
    pub choices: ClientChoices,
    /// Citadel's own traffic goes through the tunnel too, but for what the tunnel runs over.
    pub include_citadel: bool,
    pub profile: VpnProfile,
    pub path: VpnPath,
    pub helper_socket: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StartupError {
    /// Not TOML, a key missing or unknown, or a value of the wrong kind.
    Syntax(String),
    Version(u32),
    /// A key an earlier format had, and why it is gone.
    Retired {
        key: &'static str,
        why: &'static str,
    },
    /// A value that parsed but cannot be used.
    Invalid {
        key: &'static str,
        why: String,
    },
    /// A value of `[exit]` that cannot be used (the SDK's exit section, shared with the
    /// workspace server).
    Exit(ExitConfigError),
    /// No `[client]`, `[exit]` or `[relay]`; or both `[client]` and `[exit]`.
    Roles(&'static str),
}

impl std::fmt::Display for StartupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Syntax(why) => write!(f, "the VPN start-up file does not parse: {why}"),
            Self::Version(v) => write!(
                f,
                "the VPN start-up file is version {v}; this agent reads version {STARTUP_VERSION}"
            ),
            Self::Retired { key, why } => write!(f, "`{key}` is no longer read: {why}"),
            Self::Invalid { key, why } => write!(f, "`{key}` in the VPN start-up file: {why}"),
            Self::Exit(e) => write!(f, "`exit.{}` in the VPN start-up file: {}", e.key, e.why),
            Self::Roles(why) => write!(f, "the VPN start-up file {why}"),
        }
    }
}

impl std::error::Error for StartupError {}

/// The start-up file `text`, checked.
pub fn parse(text: &str) -> Result<Startup, StartupError> {
    let value: toml::Table = text
        .parse()
        .map_err(|e: toml::de::Error| StartupError::Syntax(e.to_string()))?;
    check::retired(&value)?;
    let raw: raw::RawFile = value
        .try_into()
        .map_err(|e: toml::de::Error| StartupError::Syntax(e.to_string()))?;
    check::file(raw)
}

#[cfg(test)]
mod tests;
