//! An exit's configuration section, the one schema every host reads it with: the agent's
//! start-up file (`[exit]`) and a self-hosted workspace server's own file. Every key is
//! required, every value is checked, nothing is defaulted; the host deserializes
//! [`ExitSection`] with its own format and calls [`ExitSection::check`].

mod check;
mod raw;
#[cfg(test)]
mod tests;

pub use check::parse_cidr;
pub use raw::ExitSection;

use crate::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_tun::{Offload, Performance};
use citadel_vpn::{Audience, ExitRules, Records, ServerOffer, Serves, VPN_MTU};
use std::path::PathBuf;

/// A checked exit section: what the exit installs and what it offers, from one source.
#[derive(Debug, Clone, PartialEq)]
pub struct ExitRole {
    pub label: String,
    /// The operator's own statement, or absent; never guessed.
    pub region: Option<String>,
    /// The gateway device the exit opens.
    pub device: String,
    /// The interface its clients' traffic leaves by.
    pub uplink: String,
    pub rules: ExitRules,
    /// Kilobits a second, in all and per member.
    pub limit: ResourceLimit<Bound<u32>>,
    pub records: Records,
    pub profile: Performance,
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
            records: self.records,
            limit: self.limit,
            audience,
        }
    }

    /// What [`super::serve_exit`] is started with for `audience`, the machine looked at every
    /// `machine_check` and its networks read from `own`, recording as `recording` says. Internal destinations are refused as the
    /// section's rules say.
    #[cfg(unix)]
    pub fn setup(
        &self,
        audience: Audience,
        machine_check: citadel_io::time::Duration,
        recording: super::Recording,
        own: Box<dyn super::MachineNetworks>,
    ) -> super::ExitSetup {
        super::ExitSetup {
            device: self.device.clone(),
            uplink: self.uplink.clone(),
            rules: self.rules.clone(),
            mtu: VPN_MTU,
            profile: self.profile,
            offload: self.offload,
            policy: super::ExecPolicy {
                offer: self.offer(audience),
                block_internal: self.rules.block_private_destinations,
            },
            own,
            machine_check,
            recording,
        }
    }
}
