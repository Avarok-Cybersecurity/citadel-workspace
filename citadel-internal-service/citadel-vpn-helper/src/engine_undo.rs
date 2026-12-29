//! Taking changes back (06 §6.6, 12.3): every step begun, newest first, each safe to repeat. A
//! hold takes back everything but the rules, and keeps the record so the hold survives a restart.

use std::io;

use citadel_vpn::Step;
use citadel_vpn_helper_client::wire::{Stuck, Why};

use crate::core::journal::{stuck_at, Journal, State};
use crate::core::route::route_for;
use crate::engine::Engine;
use crate::ports::{is_did_not_run, JournalStore, Os};

/// A restore that could not finish: what it could not undo, and the OS's reason.
#[derive(Debug)]
pub struct Unrestored {
    pub at: Stuck,
    pub err: io::Error,
}

impl Unrestored {
    pub(crate) fn journal(err: io::Error) -> Self {
        Self {
            at: Stuck::Journal,
            err,
        }
    }

    pub(crate) fn rules(err: io::Error) -> Self {
        Self::of(Stuck::Rules, err)
    }

    /// `at`, unless the tool could not even be started: then nothing changed, and the claim
    /// is only that the tool is missing.
    pub(crate) fn of(at: Stuck, err: io::Error) -> Self {
        let at = if is_did_not_run(&err) {
            Stuck::Tool
        } else {
            at
        };
        Self { at, err }
    }
}

impl std::fmt::Display for Unrestored {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "could not undo {:?}: {}", self.at, self.err)
    }
}

impl From<Unrestored> for io::Error {
    fn from(u: Unrestored) -> io::Error {
        io::Error::new(u.err.kind(), u.to_string())
    }
}

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// Records whether the machine is back in a state the helper can account for.
    pub(crate) fn settle<T>(&mut self, r: Result<T, Unrestored>) -> Result<T, Unrestored> {
        self.stuck = r.as_ref().err().map(|u| u.at);
        r
    }

    /// Undoes every step begun, removes the rules whatever they hold, and clears the journal. On
    /// a failure the journal is kept, so a later try (and the next start) goes again. Every
    /// restore is an "off", so the rules come off even when another undo failed: a block after an
    /// off protects nothing anyone asked for, and only the helper could lift it. Failing closed
    /// is the hold's, never a restore's.
    pub(crate) fn restore(&mut self) -> Result<(), Unrestored> {
        let r = self.restore_once();
        self.settle(r)
    }

    fn restore_once(&mut self) -> Result<(), Unrestored> {
        let Some(j) = self.journal.clone() else {
            return Ok(());
        };
        let mut first = self.undo_all(&j, true);
        // A hold this apply was begun over may still owe a release (its DNS, say).
        if let Some(held) = j.over.as_deref() {
            if let Some(u) = self.undo_all(held, false) {
                first.get_or_insert(u);
            }
        }
        if let Err(err) = self.os.remove_rules() {
            first.get_or_insert(Unrestored::rules(err));
        }
        if let Some(stuck) = first {
            return Err(stuck);
        }
        self.store.clear().map_err(Unrestored::journal)?;
        self.journal = None;
        Ok(())
    }

    /// Every step `j` began, newest first, each tried whatever the others did. The first failure.
    fn undo_all(&mut self, j: &Journal, rules_too: bool) -> Option<Unrestored> {
        let mut first = None;
        for i in (0..j.begun).rev() {
            if let Err(err) = self.undo(j, i, &j.apply.plan.steps[i], rules_too) {
                log::error!(target: "citadel", "VPN helper: undoing step {i} failed: {err}");
                let at = stuck_at(&j.apply.plan.steps[i]);
                first.get_or_insert(Unrestored::of(at, err));
            }
        }
        if let Err(err) = self.unlink(j) {
            log::error!(target: "citadel", "VPN helper: a route on the local link stays: {err}");
            first.get_or_insert(Unrestored::of(Stuck::Route, err));
        }
        self.forget_network();
        first
    }

    /// The kill switch: everything but the rules comes off (the device goes, and its routes with
    /// it), the rules are rendered without the device, and the journal says since when and why.
    pub(crate) fn hold(&mut self, since_unix: u64, why: Why) -> Result<(), Unrestored> {
        let r = self.only_rules(State::Holding { since_unix, why });
        self.settle(r)
    }

    /// The same with no clock, while the agent is there to end it.
    pub(crate) fn block(&mut self) -> Result<(), Unrestored> {
        let r = self.only_rules(State::Blocked);
        self.settle(r)
    }

    fn only_rules(&mut self, state: State) -> Result<(), Unrestored> {
        let Some(j) = self.journal.clone() else {
            return Ok(());
        };
        let saved = self.journal_mut();
        (saved.state, saved.silent_since) = (state, None);
        self.save().map_err(Unrestored::journal)?;
        // A release that fails is logged and owed: an apply over this hold finishes it first.
        let _ = self.undo_all(&j, false);
        self.journal_mut().device = None;
        self.save().map_err(Unrestored::journal)?;
        let rules = self.rules(j.begun);
        self.put_rules(&rules).map_err(Unrestored::rules)
    }

    /// An apply begun over a hold did not finish: its table back first, so nothing leaves while
    /// the new steps come off, then the hold's own journal, with its own start and limit. A step
    /// that will not come off keeps this journal, and the next try comes back here.
    pub(crate) fn back_to_hold(&mut self) -> Result<(), Unrestored> {
        let r = self.back_to_hold_once();
        self.settle(r)
    }

    fn back_to_hold_once(&mut self) -> Result<(), Unrestored> {
        let Some(j) = self.journal.clone() else {
            return Ok(());
        };
        let Some(held) = j.over.clone() else {
            return Ok(());
        };
        self.put_rules(&held.rules(held.begun))
            .map_err(Unrestored::rules)?;
        if let Some(stuck) = self.undo_all(&j, false) {
            return Err(stuck);
        }
        let state = held.state.clone();
        self.journal = Some(*held);
        self.only_rules(state)
    }

    /// One step of `j` taken back. `rules_too`: false while holding, when the rules stay.
    pub(crate) fn undo(
        &mut self,
        j: &Journal,
        i: usize,
        step: &Step,
        rules_too: bool,
    ) -> io::Result<()> {
        let dev = j.device.as_deref();
        match step {
            Step::OpenDevice { .. } => dev.map_or(Ok(()), |d| self.os.close_device(d)),
            Step::AddAddress { addr, prefix } => {
                dev.map_or(Ok(()), |d| self.os.remove_address(d, *addr, *prefix))
            }
            Step::AddRoute { net, via } => match route_for(*net, *via, dev, &j.gateways) {
                Some(route) => self.os.remove_route(&route),
                None => Ok(()),
            },
            Step::SetDns { .. } => match &j.dns_before {
                Some(before) => self.os.restore_dns(before),
                None => Ok(()),
            },
            Step::Firewall(_) if rules_too => self.put_rules(&j.rules(i)),
            Step::Firewall(_) | Step::ExitEgress(_) => Ok(()),
        }
    }
}
