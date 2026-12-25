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
    /// An agent's connection closed without a stop. Only an agent that had a tunnel up, or a
    /// block of its own, starts the kill switch's clock; a connection that only greeted, asked for
    /// status or spoke another version changes nothing, so it can never keep a machine blocked by
    /// coming and going. Returns how long the rules hold.
    pub fn agent_gone(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        let Some((its, gone)) = self.journal.as_ref().map(|j| {
            let its = matches!(j.state, State::Up | State::Blocked);
            (its, j.apply.plan.on_agent_gone)
        }) else {
            return Ok(None);
        };
        match (its, gone) {
            (true, OnAgentGone::Restore) => {
                self.restore()?;
                log::warn!(target: "citadel", "VPN helper: the agent is gone: {OUTSIDE}");
                Ok(None)
            }
            (true, OnAgentGone::Hold) => {
                self.hold(now)?;
                Ok(self.hold_left(now))
            }
            (false, _) => Ok(self.hold_left(now)),
        }
    }

    /// The agent's tunnel ended and the agent has not: block for as long as it is connected. A
    /// hold that is running out goes on doing so unless the session is back: an agent in a
    /// restart loop would otherwise never let it end. Whether there was anything to block with.
    pub fn agent_blocks(&mut self, session_back: bool) -> Result<bool, Unrestored> {
        match self.journal.as_ref().map(|j| &j.state) {
            Some(State::Up) => self.block().map(|_| true),
            Some(State::Holding { .. }) if session_back => self.block().map(|_| true),
            Some(State::Holding { .. } | State::Blocked) => Ok(true),
            _ => Ok(false),
        }
    }

    /// An unfinished try again. A block its agent still keeps is finished as that; anything else
    /// is what a start would do.
    pub fn again(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        match &self.journal {
            Some(j) if j.state == State::Blocked => self.block().map(|_| None),
            _ => self.recover(now),
        }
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
