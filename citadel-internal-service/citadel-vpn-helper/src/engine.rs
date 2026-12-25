//! The helper's one sequence of changes (06 §6.1, §6.6): each step is written to the journal
//! before it is taken, so whatever stops this process, the next start undoes exactly what was
//! begun. The order is the logic; the ports do the I/O. Applying is in engine_apply.rs, taking
//! back in engine_undo.rs, the kill switch over time in engine_hold.rs.

use std::io;
use std::time::Duration;

use citadel_vpn::IpNet;
use citadel_vpn_helper_client::wire::Stuck;

use crate::core::journal::{Journal, State};
use crate::core::recovery::{recovery, Recovery};
use crate::core::route::{Gateways, Row};
use crate::core::rules::Rules;
use crate::engine_hold::OUTSIDE;
pub use crate::engine_undo::Unrestored;
use crate::ports::{JournalStore, Os};

pub struct Engine<O: Os, J: JournalStore> {
    pub(crate) os: O,
    pub(crate) store: J,
    pub(crate) journal: Option<Journal>,
    /// What the last restore could not undo; nothing new is applied until a try clears it.
    pub(crate) stuck: Option<Stuck>,
    /// The tunnel routes added for the network the machine is on, beside the Plan's.
    pub(crate) covers: Vec<IpNet>,
    /// The machine's routes at the last look.
    pub(crate) seen: Option<(Gateways, Vec<Row>)>,
    /// The last look found nothing left to put right.
    pub(crate) settled: bool,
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
            stuck: None,
            covers: Vec::new(),
            seen: None,
            settled: false,
        }
    }

    pub(crate) fn state(&self) -> Option<&State> {
        self.journal.as_ref().map(|j| &j.state)
    }

    /// What an unfinished restore could not undo, while it is unfinished.
    pub fn stuck(&self) -> Option<Stuck> {
        self.stuck
    }

    /// What start-up does before accepting a connection (12.3), and each later try while a
    /// restore is unfinished: the journal is read again every time. Returns how long a hold has
    /// left.
    pub fn recover(&mut self, now: u64) -> Result<Option<Duration>, Unrestored> {
        let loaded = match self.store.load() {
            Ok(bytes) => bytes.map(|b| Journal::decode(&b)).transpose(),
            Err(err) => return self.settle(Err(Unrestored::journal(err))),
        };
        match recovery(loaded.clone(), now) {
            Recovery::Clean => {
                self.journal = None;
                self.settle(Ok(None))
            }
            Recovery::Unreadable => {
                log::error!(target: "citadel", "VPN helper: unreadable journal; removing its rules");
                self.journal = None;
                let r = self
                    .os
                    .remove_rules()
                    .map_err(Unrestored::rules)
                    .and_then(|_| self.store.clear().map_err(Unrestored::journal));
                self.settle(r.map(|_| None))
            }
            Recovery::Restore => {
                self.journal = loaded.ok().flatten();
                let let_out = matches!(&self.journal, Some(j) if matches!(j.state, State::Up | State::Holding { .. }));
                self.restore()?;
                if let_out {
                    log::warn!(target: "citadel", "VPN helper: started after its agent went: {OUTSIDE}");
                }
                Ok(None)
            }
            Recovery::Hold(left) => {
                self.journal = loaded.ok().flatten();
                let since = match self.journal.as_ref().map(|j| &j.state) {
                    Some(State::Holding { since_unix }) => *since_unix,
                    _ => now,
                };
                self.hold(since).map(|_| Some(left))
            }
            Recovery::BackToHold(left) => {
                self.journal = loaded.ok().flatten();
                self.back_to_hold()?;
                if matches!(&self.journal, Some(j) if j.state == State::Blocked) {
                    self.hold(now)?;
                }
                Ok(Some(left))
            }
        }
    }

    /// The person turned the VPN off.
    pub fn stop(&mut self) -> Result<(), Unrestored> {
        self.off()
    }

    /// An "off", whatever began it: the journal says `Stopping` before the first undo, so a
    /// restart that finds the undo unfinished restores too and never holds (12.3 rule 4). Not
    /// being able to say so is logged and does not stop the undo: off is off.
    pub(crate) fn off(&mut self) -> Result<(), Unrestored> {
        if self.journal.is_none() {
            return Ok(());
        }
        self.journal_mut().state = State::Stopping;
        if let Err(err) = self.save() {
            log::error!(target: "citadel", "VPN helper: marking the journal stopping failed: {err}");
        }
        self.restore()
    }

    pub(crate) fn rules(&self, steps: usize) -> Rules {
        self.journal().rules(steps)
    }

    /// The whole table replaced by `rules`, or removed when they are none.
    pub(crate) fn put_rules(&mut self, rules: &Rules) -> io::Result<()> {
        match rules.rules.is_empty() {
            true => self.os.remove_rules(),
            false => self.os.install_rules(rules),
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

    pub(crate) fn device(&self) -> io::Result<String> {
        self.journal()
            .device
            .clone()
            .ok_or_else(|| io::Error::other("no device yet"))
    }
}
