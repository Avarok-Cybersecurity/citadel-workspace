//! The journal (06 §6.6, 12.3): one record of what this helper has begun to change, written
//! before each change. Restoring reads only this, so it never guesses: the device's name, the
//! gateway an exception went by, and the DNS settings to put back are all in it.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use citadel_vpn::Step;
use citadel_vpn_helper_client::wire::{Apply, Stuck};

use crate::core::route::{Gateways, Route};
use crate::core::rules::{rules_of, Rules};

/// What an undo of `step` that failed leaves stuck, by kind.
pub fn stuck_at(step: &Step) -> Stuck {
    match step {
        Step::OpenDevice { .. } | Step::AddAddress { .. } => Stuck::Device,
        Step::AddRoute { .. } => Stuck::Route,
        Step::SetDns { .. } => Stuck::Dns,
        Step::Firewall(_) | Step::ExitEgress(_) => Stuck::Rules,
    }
}

/// The journal format this helper writes and reads.
pub const JOURNAL_VERSION: u16 = 3;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum State {
    /// Steps are being taken; `begun` says how many have started.
    Applying,
    /// Every step was taken.
    Up,
    /// Only the rules remain, and no agent has them: a connection that comes and goes without
    /// asking for them changes nothing.
    Holding,
    /// The person turned it off: whatever stops this, the next start restores.
    Stopping,
    /// Only the rules remain, and they are the connected agent's: when it goes, its Plan decides.
    Blocked,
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
    /// The person whose tunnel it is (a user number), if the caller's was known.
    pub owner: Option<u32>,
    pub state: State,
    /// Steps begun: step `i` is journalled (`begun = i + 1`) before it is taken.
    pub begun: usize,
    /// The device the first step opened, once its name is known.
    pub device: Option<String>,
    pub gateways: Gateways,
    pub dns_before: Option<DnsBefore>,
    /// Routes added on the physical link while following the network (engine_follow.rs).
    pub on_link: Vec<Route>,
    /// The hold this apply was begun over, until the apply is up: its table stays in force until
    /// this Plan's own rules replace it, and a failure or a crash returns to it (06 §6.6). Always a
    /// `Holding` or `Blocked` journal with nothing over it.
    pub over: Option<Box<Journal>>,
}

impl Journal {
    pub fn new(apply: Apply, gateways: Gateways) -> Self {
        Self {
            version: JOURNAL_VERSION,
            apply,
            owner: None,
            state: State::Applying,
            begun: 0,
            device: None,
            gateways,
            dns_before: None,
            on_link: Vec::new(),
            over: None,
        }
    }

    /// The same, begun over `held`, a hold in force.
    pub fn over_hold(apply: Apply, gateways: Gateways, held: Journal) -> Self {
        Self {
            over: Some(Box::new(held)),
            ..Self::new(apply, gateways)
        }
    }

    /// The firewall state once `steps` of this journal's steps are begun: the held table while
    /// this one is applied over a hold and not all its steps are taken, else its own rules.
    pub fn rules(&self, steps: usize) -> Rules {
        match &self.over {
            Some(held) if steps < self.apply.plan.steps.len() => held.rules(held.begun),
            _ => Rules {
                rules: rules_of(&self.apply.plan, steps),
                device: self.device.clone(),
                carriers: self.apply.carriers.clone(),
                reserved: self.apply.plan.reserved(),
            },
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
        if let Some(held) = &journal.over {
            let unfinished = matches!(journal.state, State::Applying | State::Stopping);
            let blocks = matches!(held.state, State::Holding | State::Blocked);
            if !unfinished || !blocks || held.over.is_some() {
                return Err("an apply over anything but one hold".into());
            }
            Journal::decode(&held.encode())?;
        }
        Ok(journal)
    }
}
