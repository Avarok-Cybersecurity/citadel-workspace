//! The kill switch over time (06 §6.5, 12.3): what a vanished agent leaves, and the end of a
//! hold. Split from engine.rs, which owns the order of the steps.

use std::io;
use std::time::Duration;

use citadel_vpn::OnAgentGone;

use crate::core::journal::{Journal, State};
use crate::core::recovery::hold_left;
use crate::engine::Engine;
use crate::ports::{JournalStore, Os};

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// The agent's connection closed without a stop: the Plan's choice (the kill switch).
    /// Returns how long the rules hold.
    pub fn agent_gone(&mut self, now: u64) -> io::Result<Option<Duration>> {
        let Some(j) = &self.journal else {
            return Ok(None);
        };
        match j.apply.plan.on_agent_gone {
            OnAgentGone::Restore => self.restore().map(|_| None),
            OnAgentGone::Hold => {
                let limit = j.apply.hold_limit_secs;
                self.hold(now)?;
                Ok(Some(Duration::from_secs(u64::from(limit))))
            }
        }
    }

    /// Ends a hold whose time ran out. Returns what is left when it has not.
    pub fn tick(&mut self, now: u64) -> io::Result<Option<Duration>> {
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
            None => self.restore().map(|_| None),
        }
    }

    /// The default routes now, for the route watch (06 §6.7).
    pub fn gateways(&mut self) -> io::Result<crate::core::route::Gateways> {
        self.os.gateways()
    }

    pub fn holding(&self) -> bool {
        matches!(&self.journal, Some(j) if matches!(j.state, State::Holding { .. }))
    }
}
