//! The unattended start-up file (`--vpn-startup`): an account the agent signs in to by itself,
//! the peers it accepts, and the one role it takes, a client of an exit or an exit. Parsing and
//! checking are pure; reading the file and the password is the binary's.

mod check;
mod password;
mod raw;

pub use super::unattended::UnattendedVpn;
pub use password::{password, password_file_is_private, PasswordError};

use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, ExitRules, Records};
use citadel_sdk::vpn::os::Performance;
use std::path::PathBuf;

/// The only version this agent reads.
pub const STARTUP_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq)]
pub struct Startup {
    pub account: Account,
    /// The usernames whose peer requests are accepted.
    pub accept: Vec<String>,
    pub role: Role,
    /// Whether this node forwards other members' VPN; absent leaves its volunteer choice alone.
    pub vpn_relay: Option<bool>,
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
    pub helper_socket: PathBuf,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ExitRole {
    pub label: String,
    pub region: Option<String>,
    pub device: String,
    pub uplink: String,
    pub rules: ExitRules,
    pub limit: ResourceLimit<Bound<u32>>,
    pub records: Records,
    pub profile: Performance,
    pub nft: PathBuf,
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
