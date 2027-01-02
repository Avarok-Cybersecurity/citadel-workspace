//! When the helper looks at the machine's routes, and what it tells the agent of them (06 §6.7).
//! A look starts programs, so there is none while nothing depends on the answer.

use std::time::Duration;

use crate::core::journal::State;
use crate::core::share::{plan_nets, ClientHas};
use crate::ports::{JournalStore, Os};
use crate::service::Service;

/// While a tunnel is up, whatever the OS says of the network: its routes are ours to keep right.
const UP: Duration = Duration::from_secs(2);
/// While only the rules are left, for an agent that waits to connect again. The OS's own word
/// comes first; this is for a word that was lost.
const BLOCKED: Duration = Duration::from_secs(30);

impl<O: Os, J: JournalStore> Service<O, J> {
    /// What of the machine is the tunnel's, or the block's, as an exit beside it needs to know.
    pub fn has(&mut self) -> ClientHas {
        let another_persons = !self.engine.is_the_callers_to_change();
        let journal = self.engine.journal.as_ref();
        ClientHas {
            nets: journal
                .map(|j| plan_nets(&j.apply.plan))
                .unwrap_or_default(),
            device: journal.and_then(|j| j.device.clone()),
            another_persons,
        }
    }

    /// The longest time between two looks, or none while nothing needs one.
    pub fn look_every(&self, greeted: bool) -> Option<Duration> {
        match self.engine.state() {
            Some(State::Up) => Some(UP),
            Some(State::Blocked | State::Holding) if greeted => Some(BLOCKED),
            _ => None,
        }
    }

    /// One look: puts right what a tunnel that is up needs. Whether the default route changed.
    pub fn look(&mut self) -> bool {
        let now = if self.engine.state() == Some(&State::Up) {
            if let Err(e) = self.engine.follow_network() {
                log::error!("VPN helper: following the network failed: {e}");
                return false;
            }
            self.engine.seen.as_ref().map(|(g, _)| g.clone())
        } else {
            self.engine
                .os
                .gateways()
                .map_err(|e| log::error!("VPN helper: reading the default routes failed: {e}"))
                .ok()
        };
        let Some(now) = now else {
            return false;
        };
        let applied = || self.engine.journal.as_ref().map(|j| j.gateways.clone());
        let before = self.gateways.take().or_else(applied);
        let moved = before.is_some_and(|b| b != now);
        self.gateways = Some(now);
        moved
    }
}
