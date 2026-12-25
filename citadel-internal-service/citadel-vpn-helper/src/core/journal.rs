//! The journal (06 §6.6, 12.3): one record of what this helper has begun to change, written
//! before each change. Restoring reads only this, so it never guesses: the device's name, the
//! gateway an exception went by, and the DNS settings to put back are all in it.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use citadel_vpn_helper_client::wire::Apply;

use crate::core::route::Gateways;

/// The journal format this helper writes and reads.
pub const JOURNAL_VERSION: u16 = 1;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum State {
    /// Steps are being taken; `begun` says how many have started.
    Applying,
    /// Every step was taken.
    Up,
    /// The agent went without a stop and the Plan said hold: only the rules remain.
    Holding { since_unix: u64 },
    /// The person turned it off: whatever stops this, the next start restores.
    Stopping,
}

/// The resolver settings a `SetDns` replaced.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum DnsBefore {
    /// systemd-resolved: the settings were the tunnel link's own; revert that link.
    Resolved { dev: String },
    /// `/etc/resolv.conf` was rewritten; this is what it was.
    ResolvConf(ResolvConfBefore),
    /// macOS: the primary service's DNS entry in the dynamic store, before.
    Scutil {
        service: String,
        servers: Vec<IpAddr>,
        search: Vec<String>,
        domain: Option<String>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ResolvConfBefore {
    File(Vec<u8>),
    /// A symbolic link to this absolute path.
    Link(String),
    Missing,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Journal {
    pub version: u16,
    pub apply: Apply,
    pub state: State,
    /// Steps begun: step `i` is journalled (`begun = i + 1`) before it is taken.
    pub begun: usize,
    /// The device the first step opened, once its name is known.
    pub device: Option<String>,
    pub gateways: Gateways,
    pub dns_before: Option<DnsBefore>,
}

impl Journal {
    pub fn new(apply: Apply, gateways: Gateways) -> Self {
        Self {
            version: JOURNAL_VERSION,
            apply,
            state: State::Applying,
            begun: 0,
            device: None,
            gateways,
            dns_before: None,
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        bincode::serialize(self).expect("a journal always serializes")
    }

    /// Strict and bounded, then the version and the Plan's rules: a journal this helper did not
    /// write the way it writes them is refused, and the start-up does its blind clean-up instead.
    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        let journal: Journal = citadel_vpn::codec::decode_strict(bytes)?;
        if journal.version != JOURNAL_VERSION {
            return Err(format!("journal version {}", journal.version));
        }
        journal.apply.plan.check().map_err(|e| format!("{e:?}"))?;
        if journal.begun > journal.apply.plan.steps.len() {
            return Err("more steps begun than the plan has".into());
        }
        Ok(journal)
    }
}
