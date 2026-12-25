//! The IPv6 upgrade of a client session (plan 18.3): a session on IPv4 whose server advertised an
//! IPv6 address samples it every `sample_every` and moves onto it, make-before-break, once it
//! clears the family policy's bars; it goes back when the IPv6 path turns clearly worse. The
//! decisions are `citadel_link::FamilyUpgrade`'s; this is the loop that feeds it, through
//! [`UpgradePorts`], so it is tested on paused time against an in-memory network. The session's
//! ports are `family_upgrade_ports`.
//!
//! It is retried on its own tick and after every heal: a heal forgets the counts (the network
//! that healed may not be the one that dropped) and keeps the hold-down. A failed move leaves the
//! session where it was. While a call holds one of the session's routes neither the upgrade nor
//! the way back runs (a call relayed by the server rides this link); a heal still may land on
//! either family.

use crate::macros::{ContextRequirements, FutureRequirements};
use citadel_link::{Clock, FamilyMove, FamilyPolicy, FamilyUpgrade, Measure, PreferenceSample};
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

/// A port's answer under way: `Send` where the session's tasks are.
pub(crate) type Pending<O> = Pin<Box<dyn FutureRequirements<Output = O>>>;

/// What the upgrade reads from its session and does through it.
pub(crate) trait UpgradePorts: ContextRequirements {
    /// `false` once the session ended: the loop stops.
    fn alive(&self) -> bool;
    /// The address the session's stream runs to now; `None` between streams.
    fn current(&self) -> Option<SocketAddr>;
    /// What the server advertised at connect.
    fn advertised(&self) -> Vec<SocketAddr>;
    /// How many times the session healed.
    fn heals(&self) -> u64;
    /// One authenticated round trip of the session over whatever carries it now.
    fn round_trip(&self, timeout: Duration) -> Pending<Option<Duration>>;
    /// One measurement of the path to `addr`; `None` when it did not answer within `timeout`.
    fn probe(&self, addr: SocketAddr, timeout: Duration) -> Pending<Option<Measure>>;
    /// Moves the session onto `addr`; `Err` leaves it where it was.
    fn migrate(&self, addr: SocketAddr) -> Pending<Result<(), String>>;
    /// A call holds one of the session's routes.
    fn call_holds(&self) -> bool;
}

/// Runs the upgrade of the session behind `ports` until it ends.
pub(crate) async fn run_upgrade<P: UpgradePorts>(
    ports: P,
    policy: FamilyPolicy,
    clock: Arc<dyn Clock>,
) {
    let mut link = FamilyUpgrade::new(policy);
    let mut heals = ports.heals();
    loop {
        clock
            .sleep_until(clock.now().after(policy.sample_every))
            .await;
        if !ports.alive() {
            return;
        }
        let seen = ports.heals();
        if seen != heals {
            heals = seen;
            link.healed();
        }
        tick(&ports, &mut link, clock.as_ref()).await;
    }
}

/// One sample, and the move it decides.
async fn tick<P: UpgradePorts>(ports: &P, link: &mut FamilyUpgrade, clock: &dyn Clock) {
    let Some(current) = ports.current() else {
        return;
    };
    let Some(measured) = link.to_measure(current, &ports.advertised(), ports.call_holds()) else {
        return;
    };
    let timeout = link.policy().probe_timeout;
    let (current_rtt, candidate) =
        futures::join!(ports.round_trip(timeout), ports.probe(measured, timeout));
    let sample = PreferenceSample {
        current_rtt,
        candidate,
    };
    let made = link.decide(measured, &sample, clock.now());
    let to = match made {
        FamilyMove::Stay => return,
        FamilyMove::Up(to) | FamilyMove::Back(to) => to,
    };
    let outcome = ports.migrate(to).await;
    match &outcome {
        Ok(()) => {
            log::info!(target: "citadel", "C2S session moved from {current} to {to} ({made:?})")
        }
        Err(why) => {
            log::warn!(target: "citadel", "C2S session stays on {current}: the move to {to} failed: {why}")
        }
    }
    link.moved(current, made, outcome.is_ok(), clock.now());
}

#[cfg(test)]
#[path = "family_upgrade_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "family_upgrade_call_tests.rs"]
mod call_tests;
