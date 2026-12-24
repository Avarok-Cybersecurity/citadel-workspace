//! Taking changes back (06 §6.6, 12.3): every step begun, newest first, each safe to repeat. A
//! hold takes back everything but the rules, and keeps the record so the hold survives a restart.

use std::io;

use citadel_vpn::Step;

use crate::core::journal::State;
use crate::core::route::route_for;
use crate::engine::Engine;
use crate::ports::{JournalStore, Os};

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// Undoes every step begun, removes the rules whatever they hold, and clears the journal. On
    /// a failure the journal is kept, so the next start tries again.
    pub(crate) fn restore(&mut self) -> io::Result<()> {
        let Some(j) = self.journal.clone() else {
            return Ok(());
        };
        let mut first_err = None;
        for i in (0..j.begun).rev() {
            if let Err(err) = self.undo(i, &j.apply.plan.steps[i], true) {
                log::error!(target: "citadel", "VPN helper: undoing step {i} failed: {err}");
                first_err.get_or_insert(err);
            }
        }
        if let Err(err) = self.os.remove_rules() {
            first_err.get_or_insert(err);
        }
        match first_err {
            Some(err) => Err(err),
            None => {
                self.store.clear()?;
                self.journal = None;
                Ok(())
            }
        }
    }

    /// The kill switch: everything but the rules comes off (the device goes, and its routes with
    /// it), the rules are rendered without the device, and the journal says since when.
    pub(crate) fn hold(&mut self, since_unix: u64) -> io::Result<()> {
        let Some(j) = self.journal.clone() else {
            return Ok(());
        };
        self.journal_mut().state = State::Holding { since_unix };
        self.save()?;
        for i in (0..j.begun).rev() {
            if let Err(err) = self.undo(i, &j.apply.plan.steps[i], false) {
                log::error!(target: "citadel", "VPN helper: releasing step {i} for the hold failed: {err}");
            }
        }
        self.journal_mut().device = None;
        self.save()?;
        let rules = self.rules(j.begun);
        match rules.rules.is_empty() {
            true => self.os.remove_rules(),
            false => self.os.install_rules(&rules),
        }
    }

    /// One step's undo. `rules_too`: false while holding, when the rules stay.
    fn undo(&mut self, i: usize, step: &Step, rules_too: bool) -> io::Result<()> {
        let j = self.journal().clone();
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
            Step::Firewall(_) if rules_too => {
                let left = self.rules(i);
                match left.rules.is_empty() {
                    true => self.os.remove_rules(),
                    false => self.os.install_rules(&left),
                }
            }
            Step::Firewall(_) | Step::ExitEgress(_) => Ok(()),
        }
    }
}
