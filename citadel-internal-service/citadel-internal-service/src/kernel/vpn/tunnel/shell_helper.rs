//! A helper that keeps what is in force as the real one does, and records what the shell asks of it.

use super::fakes::{pair, Far};
use super::*;
use crate::kernel::vpn::tunnel::ports::{HelperFailure, InPlace, News};
use citadel_sdk::vpn::citadel_vpn::Plan;
use futures::channel::mpsc::UnboundedSender;
use std::net::IpAddr;

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Made {
    Apply { carriers: Vec<IpAddr> },
    Hold,
    Stop,
}

/// What is in force on the machine the helper runs on, and whether the helper is there.
#[derive(Default)]
pub(super) struct Machine {
    pub(super) in_force: bool,
    /// Every call finds nobody.
    pub(super) down: bool,
    /// The connection the last call left open has ended.
    pub(super) gone: bool,
    /// What it says by itself.
    pub(super) said: Option<News>,
    /// When the tunnel was turned on, each time.
    pub(super) turned_on: Vec<u64>,
    /// How often it was told that an end is known.
    pub(super) ends_heard: usize,
    /// How often the agent said that it is there.
    pub(super) heard: usize,
}

impl Machine {
    fn in_place(&self) -> InPlace {
        match self.in_force {
            true => InPlace::Rules,
            false => InPlace::Nothing,
        }
    }
}

/// A helper that keeps what is in force as the real one does, and records each call. The test
/// gets the far end of each device it opens.
pub(super) struct Recorder {
    pub(super) calls: UnboundedSender<Made>,
    pub(super) devices: UnboundedSender<Far>,
    pub(super) machine: Arc<Mutex<Machine>>,
}

impl Recorder {
    fn made(&self, call: Made) -> Result<parking_lot::MutexGuard<'_, Machine>, HelperFailure> {
        let machine = self.machine.lock();
        if machine.down {
            return Err(HelperFailure::NotReached("nobody listens".into()));
        }
        let _ = self.calls.unbounded_send(call);
        Ok(machine)
    }
}

impl Helper for Recorder {
    fn apply(&mut self, _: &Plan, carriers: Vec<IpAddr>) -> Result<Device, HelperFailure> {
        self.made(Made::Apply { carriers })?.in_force = true;
        let ((source, sink), far) = pair();
        let _ = self.devices.unbounded_send(far);
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(()),
        })
    }
    fn hold(&mut self) -> Result<InPlace, HelperFailure> {
        Ok(self.made(Made::Hold)?.in_place())
    }
    fn alive(&mut self) -> Result<InPlace, HelperFailure> {
        let mut machine = self.machine.lock();
        if machine.down {
            return Err(HelperFailure::NotReached("nobody listens".into()));
        }
        machine.heard += 1;
        Ok(machine.in_place())
    }
    fn stop(&mut self) -> Result<(), HelperFailure> {
        self.made(Made::Stop)?.in_force = false;
        Ok(())
    }
    fn turned_on(&mut self, at_ms: u64) {
        self.machine.lock().turned_on.push(at_ms);
    }
    fn end_heard(&mut self) -> Result<(), HelperFailure> {
        self.machine.lock().ends_heard += 1;
        Ok(())
    }
    fn news(&mut self) -> Option<News> {
        let mut machine = self.machine.lock();
        if std::mem::take(&mut machine.gone) {
            return Some(News::Gone);
        }
        machine.said.take()
    }
}
