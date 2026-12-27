//! What the service does without being asked: when the agent goes, when it says nothing, and when a
//! block's time is up. Split from service.rs, which answers requests.

use std::time::Duration;

use citadel_vpn_helper_client::wire::{Ended, SILENT_AFTER_SECS};

use crate::engine::Unrestored;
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
    pub fn agent_gone(&mut self, how: Gone, now: u64) {
        let left = match how {
            Gone::Closed => self.engine.agent_gone(now),
            Gone::Unreadable => self.engine.agent_unclear(now),
        };
        match left {
            Ok(Some(left)) => {
                log::info!(
                    "VPN helper: the agent went; holding for {}s",
                    left.as_secs()
                )
            }
            Ok(None) => {}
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
        let too_long = silent >= Duration::from_secs(SILENT_AFTER_SECS.into());
        if !too_long || self.engine.stuck().is_some() {
            return false;
        }
        ended(
            "ending what a silent agent left",
            self.engine.agent_silent(silent, now),
        )
    }

    /// The schedule: a due try of an unfinished restore, otherwise the end of a hold. Whether a
    /// hold ended.
    pub fn tick(&mut self, now: u64) -> bool {
        self.engine.is_on_disk(); // Tries again what could not be written.
        let held = self.engine.clock().is_some() || self.engine.unread.is_some();
        if self.engine.stuck().is_some() {
            if self.due(now) || self.engine.unread_is_over(now) {
                self.try_recover(now);
            }
        } else {
            ended("ending the hold", self.engine.tick(now).map(|_| false));
        }
        held && self.engine.journal.is_none() && self.engine.unread.is_none()
    }
}

fn ended(what: &str, r: Result<bool, Unrestored>) -> bool {
    r.unwrap_or_else(|u| {
        log::error!("VPN helper: {what} failed: {u}");
        false
    })
}
