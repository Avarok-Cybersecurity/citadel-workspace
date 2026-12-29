//! What the service does without being asked: when the agent goes, when it says nothing, and when an
//! unfinished restore is due another try. Split from service.rs, which answers requests.

use std::time::Duration;

use citadel_vpn_helper_client::wire::Ended;

use crate::engine_unread::Unread;
use crate::ports::{JournalStore, Os};
use crate::service::Service;

/// How a connection ended without a stop.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Gone {
    /// It closed: the agent's setting decides.
    Closed,
    /// It said something this helper cannot read, and was closed for it.
    Unreadable,
}

impl<O: Os, J: JournalStore> Service<O, J> {
    /// The agent's connection ended without a stop.
    pub fn agent_gone(&mut self, how: Gone) {
        let left = match how {
            Gone::Closed => self.engine.agent_gone(),
            Gone::Unreadable => self.engine.agent_unclear(),
        };
        match left {
            Ok(()) => self.say_if_blocking(),
            Err(u) => log::error!("VPN helper: restoring after the agent went failed: {u}"),
        }
    }

    /// The last end, as its own person's agent is told it.
    pub fn untold(&mut self, person: Option<u32>, now: u64) -> Option<Ended> {
        self.asked_by(person);
        self.engine.untold(now)
    }

    /// The connected agent's last word was `silent` ago, in time the machine was awake. Whether
    /// everything was put back for it.
    pub fn heard_nothing(&mut self, silent: Duration, now: u64) -> bool {
        if self.engine.stuck().is_some() {
            return false;
        }
        self.engine.agent_silent(silent, now).unwrap_or_else(|u| {
            log::error!("VPN helper: ending what a silent agent left failed: {u}");
            false
        })
    }

    /// The schedule: a due try of an unfinished restore, and of what could not be written.
    pub fn tick(&mut self, now: u64) {
        self.engine.is_on_disk();
        let turned_off = self.engine.unread == Some(Unread::TurnedOff);
        if self.due(now) || turned_off {
            self.try_recover(now);
        }
    }
}
