//! The kill switch over time (06 §6.5, 12.3): what a vanished agent leaves, and the end of a
//! hold. Split from engine.rs, which owns the order of the steps.

use std::io;
use std::time::Duration;

use citadel_vpn::OnAgentGone;

use crate::core::journal::{Journal, State};
use crate::core::recovery::hold_left;
use crate::engine::{Engine, Unrestored};
use crate::ports::{JournalStore, Os};

/// What every end of a block that nobody asked for says in the log.
pub(crate) const OUTSIDE: &str = "traffic now leaves outside the VPN";

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// An agent's connection closed without a stop. Only a tunnel that was up and lost its agent
    /// starts the kill switch's clock; a connection that only greeted, asked for status or spoke
    /// another version changes nothing, so it can never keep a machine blocked by coming and
    /// going. Returns how long the rules hold.
    pub fn agent_gone(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        let Some((up, gone, limit)) = self.journal.as_ref().map(|j| {
            let up = j.state == State::Up;
            (up, j.apply.plan.on_agent_gone, j.apply.hold_limit_secs)
        }) else {
            return Ok(None);
        };
        match (up, gone) {
            (true, OnAgentGone::Restore) => {
                self.restore()?;
                log::warn!(target: "citadel", "VPN helper: the agent is gone: {OUTSIDE}");
                Ok(None)
            }
            (true, OnAgentGone::Hold) => {
                self.hold(now)?;
                Ok(Some(Duration::from_secs(u64::from(limit))))
            }
            (false, _) => Ok(self.hold_left(now)),
        }
    }

    /// The agent asks to block before it lets go, for a reason that is not its own end: held now,
    /// whatever the Plan says of an agent that goes. A hold in force keeps its clock. `None` when
    /// nothing is up.
    pub fn hold_now(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        if matches!(&self.journal, Some(j) if j.state == State::Up) {
            self.hold(now)?;
        }
        Ok(self.hold_left(now))
    }

    /// Ends a hold whose time ran out. Returns what is left when it has not.
    pub fn tick(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        let Some(Journal {
            state: State::Holding { since_unix },
            apply,
            ..
        }) = &self.journal
        else {
            return Ok(None);
        };
        match hold_left(*since_unix, apply.hold_limit_secs, now) {
            Some(left) => Ok(Some(left)),
            None => {
                self.restore()?;
                log::warn!(target: "citadel", "VPN helper: the block's time is up: {OUTSIDE}");
                Ok(None)
            }
        }
    }

    /// The default routes now, for the route watch (06 §6.7).
    pub fn gateways(&mut self) -> io::Result<crate::core::route::Gateways> {
        self.os.gateways()
    }

    pub fn holding(&self) -> bool {
        matches!(&self.journal, Some(j) if matches!(j.state, State::Holding { .. }))
    }

    /// What a hold in force has left, for the greeting.
    pub fn hold_left(&self, now: u64) -> Option<Duration> {
        match &self.journal {
            Some(Journal {
                state: State::Holding { since_unix },
                apply,
                ..
            }) => hold_left(*since_unix, apply.hold_limit_secs, now),
            _ => None,
        }
    }
}
