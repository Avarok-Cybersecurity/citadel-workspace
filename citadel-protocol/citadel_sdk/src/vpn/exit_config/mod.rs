//! An exit's configuration section, the one schema every host reads it with: the agent's
//! start-up file (`[exit]`) and a self-hosted workspace server's own file. Every key is
//! required, every value is checked, nothing is defaulted; the host deserializes
//! [`ExitSection`] with its own format and calls [`ExitSection::check`].

mod check;
mod raw;
#[cfg(test)]
pub(crate) mod tests;

pub use check::parse_cidr;
pub use raw::ExitSection;

use crate::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_tun::{Offload, Performance};
use citadel_vpn::{Audience, ExitRules, PerMember, RecordsOffer, ServerOffer, Serves, VPN_MTU};
use std::path::PathBuf;

/// A checked exit section: what the exit installs and what it offers, from one source.
#[derive(Debug, Clone, PartialEq)]
pub struct ExitRole {
    pub label: String,
    /// The operator's own statement, or absent; never guessed.
    pub region: Option<String>,
    pub rules: ExitRules,
    /// Kilobits a second, in all and per member.
    pub limit: ResourceLimit<Bound<u32>>,
    pub records: RecordsRule,
    pub profile: Performance,
    /// What the host itself sets the exit up on. `None` where somebody else does, who names both
    /// ends: the privileged helper of a person's computer.
    pub machine: Option<MachineEnds>,
}

/// What an exit's operator states of connection records (19-connection-records.md §19.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RecordsRule {
    pub default: RecordsDefault,
    /// How long a record is kept.
    pub days: u16,
    /// The most the records may take on disk.
    pub most_bytes: u64,
}

/// Whether members who made no choice of their own are recorded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecordsDefault {
    /// As the workspace's setting says: off until the workspace says on.
    Workspace,
    On,
    Off,
}

/// Where a host with the privilege for it sets an exit up.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MachineEnds {
    /// The gateway device the exit opens: 1 to 15 of `[a-z0-9]`.
    pub device: String,
    /// The interface its clients' traffic leaves by.
    pub uplink: String,
    pub offload: Offload,
    /// The `nft` binary the egress runs, by absolute path.
    pub nft: PathBuf,
}

/// A value of the section that cannot be used: its key within the section, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExitConfigError {
    pub key: &'static str,
    pub why: String,
}

impl std::fmt::Display for ExitConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "`{}`: {}", self.key, self.why)
    }
}

impl std::error::Error for ExitConfigError {}

impl ExitRole {
    /// What this exit offers `audience`: the same pools, resolvers and limit it installs.
    pub fn offer(&self, audience: Audience) -> ServerOffer {
        ServerOffer {
            label: self.label.clone(),
            region: self.region.clone(),
            serves: Serves::Internet,
            v4_pool: self.rules.v4_pool,
            v6_prefix: self.rules.v6_prefix,
            resolvers: self.rules.resolvers.clone(),
            mtu: VPN_MTU,
            records: RecordsOffer {
                on: self.records.default == RecordsDefault::On,
                days: self.records.days,
            },
            limit: self.limit,
            audience,
        }
    }

    /// The connections the exit lets one member have.
    pub(crate) fn per_member(&self) -> PerMember {
        PerMember {
            open: self.rules.tracked_connections as usize,
            new_per_second: self.rules.new_connections_per_second,
        }
    }

    /// What [`super::serve_exit`] and [`super::serve_held`] are started with to run this exit as
    /// `run` says, and its clients.
    /// Internal destinations are refused as the section's rules say.
    #[cfg(unix)]
    pub fn setup(
        &self,
        run: super::ExitRun,
    ) -> (
        super::ExitSetup,
        futures::stream::BoxStream<'static, super::ExitClient>,
    ) {
        let setup = super::ExitSetup {
            rules: self.rules.clone(),
            mtu: VPN_MTU,
            profile: self.profile,
            policy: super::ExecPolicy {
                offer: run.offer,
                block_internal: self.rules.block_private_destinations,
                open: run.open,
                records_by_default: run.records_by_default,
            },
            own: run.own,
            recording: run.recording,
        };
        (setup, run.clients)
    }
}
