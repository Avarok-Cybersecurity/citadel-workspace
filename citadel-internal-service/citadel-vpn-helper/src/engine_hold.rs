//! The kill switch over time (06 §6.5, 12.3): what a vanished agent leaves, and the end of a
//! hold. Split from engine.rs, which owns the order of the steps.

use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Why, Workspace};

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
        let clocked = std::mem::take(&mut self.agents_clock);
        let Some((its, gone)) = self.journal.as_ref().map(|j| {
            let its = matches!(j.state, State::Up | State::Blocked);
            (its, j.apply.plan.on_agent_gone)
        }) else {
            return Ok(None);
        };
        match (its || clocked, gone) {
            (true, OnAgentGone::Restore) => {
                self.restore()?;
                log::warn!(target: "citadel", "VPN helper: the agent is gone: {OUTSIDE}");
                Ok(None)
            }
            (true, OnAgentGone::Hold) if its => {
                let (since, why) = self.clock().unwrap_or((now, Why::AgentGone));
                self.hold(since, why)?;
                Ok(self.hold_left(now))
            }
            _ => Ok(self.hold_left(now)),
        }
    }

    /// The agent said something that cannot be read, and its connection was closed for it. Nothing
    /// unknown lifts a block that is there: it stays for its whole time, whatever the setting. One
    /// that is not there is not begun: a tunnel ends as its setting says.
    pub fn agent_unclear(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        self.agents_clock = false;
        match self.state() {
            Some(State::Blocked) => self.hold(now, Why::AgentGone)?,
            _ => return self.agent_gone(now),
        }
        Ok(self.hold_left(now))
    }

    /// The agent's tunnel ended and the agent has not: block, with the clock its workspace says.
    /// Whether there was anything to block with.
    pub fn agent_blocks(&mut self, workspace: Workspace, now: u64) -> Result<bool, Unrestored> {
        match (self.state(), workspace) {
            (Some(State::Up), Workspace::There) => self.block().map(|_| true),
            (Some(State::Up), Workspace::Away { for_secs }) => {
                let away = (now.saturating_sub(for_secs.into()), Why::WorkspaceAway);
                let clock = self.clock().filter(|(since, _)| *since <= away.0);
                let (since, why) = clock.unwrap_or(away);
                self.counts_from(since, why)
            }
            _ => self.agent_says(workspace, now),
        }
    }

    /// What the agent says of its workspace moves a block's clock and nothing else. A clock that
    /// runs ends only when the workspace is there: repeats, and an agent in a restart loop, would
    /// otherwise never let it end. Whether anything is in force.
    pub fn agent_says(&mut self, workspace: Workspace, now: u64) -> Result<bool, Unrestored> {
        let runs_since = match self.state() {
            Some(State::Up) => {
                if workspace == Workspace::There && self.clock().is_some() {
                    self.silent_since(None);
                }
                return Ok(true);
            }
            Some(State::Blocked) => None,
            Some(State::Holding { since_unix, .. }) => Some(*since_unix),
            _ => return Ok(false),
        };
        match (workspace, runs_since) {
            (Workspace::There, None) => Ok(true),
            (Workspace::There, Some(_)) => {
                self.agents_clock = false;
                self.block().map(|_| true)
            }
            (Workspace::Away { for_secs }, since) => {
                let away = now.saturating_sub(for_secs.into());
                match since {
                    None => self.counts_from(away, Why::WorkspaceAway),
                    Some(since) if away < since => {
                        self.hold(away, Why::WorkspaceAway).map(|_| true)
                    }
                    Some(_) => Ok(true),
                }
            }
        }
    }

    /// A block of the connected agent's gets its clock.
    fn counts_from(&mut self, since_unix: u64, why: Why) -> Result<bool, Unrestored> {
        self.agents_clock = true;
        self.hold(since_unix, why).map(|_| true)
    }

    /// The clock over a tunnel that is up. One that cannot be written down runs all the same.
    fn silent_since(&mut self, since: Option<u64>) {
        self.journal_mut().silent_since = since;
        if let Err(err) = self.save() {
            log::error!(target: "citadel", "VPN helper: writing down that its agent says nothing, or speaks again, failed: {err}");
        }
    }

    /// The connected agent has said nothing for `silent`, which counts from its last word. A block
    /// gets its clock, and so does a tunnel that is up, which stays until that ran out, if the Plan
    /// says hold. If it says restore, everything is put back once the silence itself has lasted the
    /// whole limit. Whether it was.
    pub fn agent_silent(&mut self, silent: Duration, now: u64) -> Result<bool, Unrestored> {
        let Some(j) = &self.journal else {
            return Ok(false);
        };
        let limit = Duration::from_secs(j.apply.hold_limit_secs.into());
        let last_word = now.saturating_sub(silent.as_secs());
        let holds = j.apply.plan.on_agent_gone == OnAgentGone::Hold;
        match j.state {
            State::Up if holds => {
                if j.silent_since.is_none() {
                    self.silent_since(Some(last_word));
                    log::warn!(target: "citadel", "VPN helper: its agent says nothing: the tunnel's time counts");
                }
                Ok(false)
            }
            State::Blocked => {
                self.counts_from(last_word, Why::AgentSilent)?;
                log::warn!(target: "citadel", "VPN helper: its agent says nothing: the block's time counts");
                Ok(false)
            }
            State::Up if silent >= limit => {
                self.end(Why::AgentSilent, now)?;
                log::warn!(target: "citadel", "VPN helper: its agent said nothing for too long: {OUTSIDE}");
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    /// An unfinished try again. A block, with or without a clock, is finished as that, also when
    /// the journal on disk could not be told of it; anything else is what a start would do.
    pub fn again(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        match &self.journal {
            Some(j) if j.state == State::Blocked => self.block().map(|_| None),
            Some(Journal {
                state: State::Holding { since_unix, why },
                apply,
                ..
            }) => {
                let (since, why) = (*since_unix, *why);
                match hold_left(since, apply.hold_limit_secs, now) {
                    Some(left) => self.hold(since, why).map(|_| Some(left)),
                    None => self.end(why, now).map(|_| None),
                }
            }
            _ => self.recover(now),
        }
    }

    /// Ends a block, or a tunnel whose agent fell silent, whose time ran out. Returns what is left
    /// when it has not.
    pub fn tick(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        let Some((since, why)) = self.clock() else {
            return Ok(None);
        };
        match hold_left(since, self.journal().apply.hold_limit_secs, now) {
            Some(left) => Ok(Some(left)),
            None => {
                self.end(why, now)?;
                log::warn!(target: "citadel", "VPN helper: its time is up ({why:?}): {OUTSIDE}");
                Ok(None)
            }
        }
    }

    pub fn holding(&self) -> bool {
        matches!(&self.journal, Some(j) if matches!(j.state, State::Holding { .. }))
    }

    /// What a hold in force has left, for the greeting. One whose time is up blocks until `tick`
    /// put everything back, so it has nothing left and is still said.
    pub fn hold_left(&self, now: u64) -> Option<Duration> {
        match &self.journal {
            Some(Journal {
                state: State::Holding { since_unix, .. },
                apply,
                ..
            }) => Some(hold_left(*since_unix, apply.hold_limit_secs, now).unwrap_or_default()),
            _ => None,
        }
    }
}
