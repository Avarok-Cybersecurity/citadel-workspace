//! The helper's one sequence of changes (06 §6.1, §6.6): each step is written to the journal
//! before it is taken, so whatever stops this process, the next start undoes exactly what was
//! begun. The order is the logic; the ports do the I/O.

use std::io;
use std::time::Duration;

use citadel_vpn::Step;
use citadel_vpn_helper_client::wire::{Apply, Refusal};

use crate::core::admit::admit;
use crate::core::journal::{Journal, State};
use crate::core::recovery::{recovery, Recovery};
use crate::core::route::route_for;
use crate::core::rules::{rules_of, Rules};
use crate::ports::{JournalStore, Os};

pub struct Engine<O: Os, J: JournalStore> {
    pub(crate) os: O,
    pub(crate) store: J,
    pub(crate) journal: Option<Journal>,
}

/// The device, now in force, for the agent.
pub struct Up<H> {
    pub device: String,
    pub handover: H,
}

impl<O: Os, J: JournalStore> Engine<O, J> {
    pub fn new(os: O, store: J) -> Self {
        Self {
            os,
            store,
            journal: None,
        }
    }

    /// What start-up does before accepting a connection (12.3). Returns how long a hold has left.
    pub fn recover(&mut self, now: u64) -> io::Result<Option<Duration>> {
        let loaded = self
            .store
            .load()?
            .map(|bytes| Journal::decode(&bytes))
            .transpose();
        match recovery(loaded.clone(), now) {
            Recovery::Clean => Ok(None),
            Recovery::Unreadable => {
                log::error!(target: "citadel", "VPN helper: unreadable journal; removing its rules");
                self.os.remove_rules()?;
                self.store.clear()?;
                Ok(None)
            }
            Recovery::Restore => {
                self.journal = loaded.ok().flatten();
                self.restore().map(|_| None)
            }
            Recovery::Hold(left) => {
                self.journal = loaded.ok().flatten();
                let since = match self.journal.as_ref().map(|j| &j.state) {
                    Some(State::Holding { since_unix }) => *since_unix,
                    _ => now,
                };
                self.hold(since)?;
                Ok(Some(left))
            }
        }
    }

    pub fn apply(&mut self, apply: Apply) -> Result<Up<O::Handover>, Refusal> {
        admit(&apply)?;
        if let Some(j) = &self.journal {
            if j.state == State::Up && j.apply.plan == apply.plan {
                return self.new_carriers(apply.carriers);
            }
            if j.state == State::Up {
                self.restore().map_err(|_| Refusal::Failed { step: 0 })?;
            }
        }
        let gateways = self
            .os
            .gateways()
            .map_err(|_| Refusal::Failed { step: 0 })?;
        // A held table stays installed until this Plan's own rules replace it: no gap between
        // the old rules and the new ones.
        self.journal = Some(Journal::new(apply, gateways));
        let steps = self.journal().apply.plan.steps.clone();
        let mut handover = None;
        for (i, step) in steps.iter().enumerate() {
            if let Err(err) = self.take(i, step, &mut handover) {
                log::error!(target: "citadel", "VPN helper: step {i} failed: {err}");
                let _ = self.restore();
                return Err(Refusal::Failed {
                    step: u16::try_from(i).unwrap_or(u16::MAX),
                });
            }
        }
        if rules_of(&self.journal().apply.plan, steps.len()).is_empty() {
            self.os
                .remove_rules()
                .map_err(|_| Refusal::Failed { step: 0 })?;
        }
        self.journal_mut().state = State::Up;
        self.save().map_err(|_| Refusal::Failed { step: 0 })?;
        let device = self
            .journal()
            .device
            .clone()
            .expect("the first step opened it");
        let handover = handover.expect("the first step opened it");
        Ok(Up { device, handover })
    }

    fn new_carriers(
        &mut self,
        carriers: Vec<std::net::IpAddr>,
    ) -> Result<Up<O::Handover>, Refusal> {
        let failed = |_| Refusal::Failed { step: 0 };
        self.journal_mut().apply.carriers = carriers;
        self.save().map_err(failed)?;
        let steps = self.journal().begun;
        self.os.install_rules(&self.rules(steps)).map_err(failed)?;
        let device = self
            .journal()
            .device
            .clone()
            .expect("an Up journal has its device");
        let handover = self.os.handover(&device).map_err(failed)?;
        Ok(Up { device, handover })
    }

    fn take(
        &mut self,
        i: usize,
        step: &Step,
        handover: &mut Option<O::Handover>,
    ) -> io::Result<()> {
        if let Step::SetDns { .. } = step {
            let dev = self.device()?;
            let before = self.os.read_dns(&dev)?;
            self.journal_mut().dns_before = Some(before);
        }
        self.journal_mut().begun = i + 1;
        self.save()?;
        match step {
            Step::OpenDevice { mtu } => {
                let opened = self.os.open_device(*mtu)?;
                self.journal_mut().device = Some(opened.name);
                *handover = Some(opened.handover);
                self.save()
            }
            Step::AddAddress { addr, prefix } => {
                let dev = self.device()?;
                self.os.add_address(&dev, *addr, *prefix)
            }
            Step::AddRoute { net, via } => {
                let j = self.journal();
                match route_for(*net, *via, j.device.as_deref(), &j.gateways) {
                    Some(route) => self.os.add_route(&route),
                    None => Ok(()),
                }
            }
            Step::SetDns { resolvers } => {
                let dev = self.device()?;
                let before = self.journal().dns_before.clone().expect("journalled above");
                self.os.set_dns(&dev, resolvers, &before)
            }
            Step::Firewall(_) => self.os.install_rules(&self.rules(i + 1)),
            Step::ExitEgress(_) => Err(io::Error::other("an exit's step on a client")),
        }
    }

    /// The person turned the VPN off.
    pub fn stop(&mut self) -> io::Result<()> {
        if self.journal.is_none() {
            return Ok(());
        }
        self.journal_mut().state = State::Stopping;
        self.save()?;
        self.restore()
    }

    pub(crate) fn rules(&self, steps: usize) -> Rules {
        let j = self.journal();
        Rules {
            rules: rules_of(&j.apply.plan, steps),
            device: j.device.clone(),
            carriers: j.apply.carriers.clone(),
        }
    }

    pub(crate) fn journal(&self) -> &Journal {
        self.journal.as_ref().expect("a journal is in force")
    }

    pub(crate) fn journal_mut(&mut self) -> &mut Journal {
        self.journal.as_mut().expect("a journal is in force")
    }

    pub(crate) fn save(&mut self) -> io::Result<()> {
        let j = self.journal.as_ref().expect("a journal is in force");
        self.store.save(j)
    }

    fn device(&self) -> io::Result<String> {
        self.journal()
            .device
            .clone()
            .ok_or_else(|| io::Error::other("no device yet"))
    }
}
