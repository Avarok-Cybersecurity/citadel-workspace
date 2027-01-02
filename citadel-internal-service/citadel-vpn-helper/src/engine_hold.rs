//! The kill switch without its agent (06 §6.5, 12.3): what an agent that went, or that says
//! nothing, leaves. Where its Plan says hold, blocking stays until a new Plan is up or a person
//! turns the VPN off, and no time ends it. Split from engine.rs, which owns the order of the steps.

use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Why, SILENT_TUNNEL_ENDS_AFTER_SECS};

use crate::core::journal::State;
use crate::engine::{Engine, Unrestored};
use crate::ports::{JournalStore, Os};

/// What every end that nobody asked for says in the log.
pub(crate) const OUTSIDE: &str = "traffic now leaves outside the VPN";

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// An agent's connection closed without a stop. What was not that agent's, a hold it only
    /// greeted, stays as it is: a connection that asks for status or speaks another version changes
    /// nothing.
    pub fn agent_gone(&mut self) -> Result<(), Unrestored> {
        let its = matches!(self.state(), Some(State::Up | State::Blocked));
        let Some(j) = self.journal.as_ref().filter(|_| its) else {
            return Ok(());
        };
        match j.apply.plan.on_agent_gone {
            OnAgentGone::Hold => self.hold(),
            OnAgentGone::Restore => {
                self.restore()?;
                log::warn!(target: "citadel", "VPN helper: the agent is gone: {OUTSIDE}");
                Ok(())
            }
        }
    }

    /// The agent said something that cannot be read, and its connection was closed for it. Nothing
    /// unknown lifts a block that is there, whatever the setting. One that is not there is not
    /// begun: a tunnel ends as its setting says.
    pub fn agent_unclear(&mut self) -> Result<(), Unrestored> {
        match self.state() {
            Some(State::Blocked) => self.hold(),
            _ => self.agent_gone(),
        }
    }

    /// The agent's tunnel ended and the agent has not: block. Whether there was anything to block
    /// with.
    pub fn agent_blocks(&mut self) -> Result<bool, Unrestored> {
        match self.state() {
            Some(State::Up) => self.block().map(|_| true),
            _ => self.agent_says(),
        }
    }

    /// The agent is there: a hold an earlier one left is this one's from now on. Whether anything
    /// is in force.
    pub fn agent_says(&mut self) -> Result<bool, Unrestored> {
        match self.state() {
            Some(State::Up | State::Blocked) => Ok(true),
            Some(State::Holding) => self.block().map(|_| true),
            Some(State::Applying | State::Stopping) | None => Ok(false),
        }
    }

    /// The connected agent has said nothing for `silent`. Only a tunnel without the kill switch is
    /// put back for it. Whether it was.
    pub fn agent_silent(&mut self, silent: Duration, now: u64) -> Result<bool, Unrestored> {
        let too_long = silent >= Duration::from_secs(SILENT_TUNNEL_ENDS_AFTER_SECS.into());
        let restores = self.journal.as_ref().is_some_and(|j| {
            j.state == State::Up && j.apply.plan.on_agent_gone == OnAgentGone::Restore
        });
        if !too_long || !restores {
            return Ok(false);
        }
        self.end(Why::AgentSilent, now)?;
        log::warn!(target: "citadel", "VPN helper: its agent said nothing for too long: {OUTSIDE}");
        Ok(true)
    }

    /// An unfinished try again. A block is finished as that, also when the journal on disk could
    /// not be told of it; anything else is what a start would do.
    pub fn again(&mut self) -> Result<(), Unrestored> {
        match self.state() {
            Some(State::Blocked) => self.block(),
            Some(State::Holding) => self.hold(),
            _ => self.recover(),
        }
    }

    /// Whether the kill switch blocks with no tunnel.
    pub fn is_blocking(&self) -> bool {
        matches!(self.state(), Some(State::Holding | State::Blocked))
    }
}
