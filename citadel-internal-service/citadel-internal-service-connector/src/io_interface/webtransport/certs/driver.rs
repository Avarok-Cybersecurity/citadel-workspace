//! Keeps the loopback certificates on schedule: loads them at start, mints and switches as
//! schedule.rs says, persists every change (store.rs), rewrites the menu-bar link, and publishes
//! the result to the listener, which serves it and announces it to every live page.
//!
//! `advance` is the whole decision loop and takes the time as an argument, so it is tested
//! without a clock; `run` only repeats it on the wall clock.

use super::schedule::{next_step, Schedule, Step};
use super::store::{CertStore, Slot};
use super::{hex, ServedCerts, StoredCert};
use citadel_io::tokio::sync::watch;
use std::io;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The wall clock is re-read at least this often: a laptop that slept through a due step
/// catches up within the hour of waking, whatever the monotonic timer believes.
pub const RECHECK: Duration = Duration::from_secs(3600);

/// The two slots and where they are kept: the decision loop, without anything to publish to.
pub struct Rotation {
    store: Arc<dyn CertStore>,
    schedule: Schedule,
    current: Option<StoredCert>,
    next: Option<StoredCert>,
}

pub struct CertDriver {
    rotation: Rotation,
    port: u16,
    tx: watch::Sender<ServedCerts>,
}

/// A slot's certificate, if it can be served; a damaged one is reported and replaced.
fn loaded(store: &dyn CertStore, slot: Slot) -> Option<StoredCert> {
    match store.load(slot) {
        Ok(Some(cert)) if cert.identity().is_ok() => Some(cert),
        Ok(Some(_)) => {
            log::warn!(target: "citadel", "the stored loopback certificate ({slot:?}) is not usable; minting a new one");
            None
        }
        Ok(None) => None,
        Err(e) => {
            log::warn!(target: "citadel", "the stored loopback certificate ({slot:?}) could not be read ({e}); minting a new one");
            None
        }
    }
}

pub fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl Rotation {
    /// What `store` kept; a damaged slot reads as empty, after a warning.
    pub fn load(store: Arc<dyn CertStore>, schedule: Schedule) -> Self {
        let current = loaded(store.as_ref(), Slot::Current);
        let next = loaded(store.as_ref(), Slot::Next);
        Self {
            store,
            schedule,
            current,
            next,
        }
    }

    /// Apply every step due at `now_unix`, persisting each; how long until the next one and
    /// whether anything changed. Bounded by `steps_to_settle`: a schedule that never waits is an
    /// error, which `run` logs and retries later, not a loop minting certificates for ever.
    pub fn advance(&mut self, now_unix: u64) -> io::Result<(Duration, bool)> {
        let mut changed = false;
        let bound: usize = self.schedule.steps_to_settle();
        for _ in 0..=bound {
            let step = next_step(
                &self.schedule,
                now_unix,
                self.current.as_ref().map(|c| c.starts_unix),
                self.next.as_ref().map(|c| c.starts_unix),
            );
            match step {
                Step::Wait(d) => return Ok((d, changed)),
                Step::MintFresh => {
                    let fresh = mint(now_unix)?;
                    self.store.save(Slot::Current, &fresh)?;
                    self.store.clear(Slot::Next)?;
                    self.current = Some(fresh);
                    self.next = None;
                    log::warn!(target: "citadel", "minted a fresh loopback certificate; pages need a new link from the menu bar");
                }
                Step::MintNext => {
                    let current = self
                        .current
                        .as_ref()
                        .expect("the schedule mints a successor only to a current");
                    let next = mint(self.schedule.successor_starts(current.starts_unix))?;
                    self.store.save(Slot::Next, &next)?;
                    self.next = Some(next);
                    log::info!(target: "citadel", "minted the next loopback certificate; announcing it to open pages");
                }
                Step::Switch => {
                    let promoted = self
                        .next
                        .take()
                        .expect("schedule switches only to a usable next");
                    self.store.save(Slot::Current, &promoted)?;
                    self.store.clear(Slot::Next)?;
                    self.current = Some(promoted);
                    log::info!(target: "citadel", "switched to the next loopback certificate; minting its successor");
                }
            }
            changed = true;
        }
        Err(io::Error::other(format!(
            "the loopback certificate schedule took more than {bound} steps without waiting"
        )))
    }

    /// What to serve; `None` only before the first `advance`, which always leaves both slots full.
    pub fn served(&self) -> Option<ServedCerts> {
        Some(ServedCerts {
            served: self.current.clone()?,
            next: self.next.as_ref()?.hash(),
        })
    }
}

/// Certificates loaded and current, before the listener has a port: nothing is published yet,
/// so the link is never written with a port the listener did not get.
pub struct PreparedCerts {
    rotation: Rotation,
    tx: watch::Sender<ServedCerts>,
}

impl PreparedCerts {
    /// The listener got `port`: write the link with it and keep the certificates on schedule.
    pub fn listening_on(self, port: u16) -> io::Result<CertDriver> {
        let driver = CertDriver {
            rotation: self.rotation,
            port,
            tx: self.tx,
        };
        driver.publish()?;
        Ok(driver)
    }
}

impl CertDriver {
    /// Load what was kept and bring it up to date at `now_unix`, so a certificate exists before
    /// the listener binds. The receiver is what the listener serves from; the link is written
    /// once the listener's port is known ([`PreparedCerts::listening_on`]).
    pub fn prepare(
        store: Arc<dyn CertStore>,
        schedule: Schedule,
        now_unix: u64,
    ) -> io::Result<(PreparedCerts, watch::Receiver<ServedCerts>)> {
        let mut rotation = Rotation::load(store, schedule);
        rotation.advance(now_unix)?;
        let served = rotation
            .served()
            .expect("advance leaves a current certificate");
        let (tx, rx) = watch::channel(served);
        Ok((PreparedCerts { rotation, tx }, rx))
    }

    /// [`CertDriver::prepare`], for a listener whose `port` is known before it binds.
    pub fn start(
        store: Arc<dyn CertStore>,
        schedule: Schedule,
        port: u16,
        now_unix: u64,
    ) -> io::Result<(Self, watch::Receiver<ServedCerts>)> {
        let (prepared, rx) = Self::prepare(store, schedule, now_unix)?;
        Ok((prepared.listening_on(port)?, rx))
    }

    /// One pass of the loop at `now_unix`; how long until the next step.
    pub fn tick(&mut self, now_unix: u64) -> io::Result<Duration> {
        let (wait, changed) = self.rotation.advance(now_unix)?;
        if changed {
            self.publish()?;
        }
        Ok(wait)
    }

    fn publish(&self) -> io::Result<()> {
        let value = self
            .rotation
            .served()
            .expect("advance leaves a current certificate");
        self.rotation
            .store
            .write_link(&format!("{}.{}", self.port, hex(&value.served.hash())))?;
        self.tx.send_if_modified(|old| {
            let changed = *old != value;
            *old = value;
            changed
        });
        Ok(())
    }

    /// Repeat `tick` on the wall clock for the life of the agent. A failed step (a full disk)
    /// is logged and retried at the next check; the certificate already served keeps serving.
    pub async fn run(mut self) {
        loop {
            let wait = match self.tick(now_unix()) {
                Ok(d) => d,
                Err(e) => {
                    log::error!(target: "citadel", "the loopback certificate could not be rotated: {e}");
                    RECHECK
                }
            };
            citadel_io::tokio::time::sleep(wait.min(RECHECK).max(Duration::from_secs(1))).await;
        }
    }
}

fn mint(now_unix: u64) -> io::Result<StoredCert> {
    StoredCert::mint(now_unix).map_err(io::Error::other)
}

#[cfg(test)]
#[path = "driver_tests.rs"]
mod tests;
