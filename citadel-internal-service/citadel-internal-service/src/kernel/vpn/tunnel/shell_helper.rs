//! A helper that keeps what is in force as the real one does, with its clock, and records what the
//! shell asks of it.

use super::fakes::{pair, Far};
use super::*;
use crate::kernel::vpn::tunnel::core::Because;
use crate::kernel::vpn::tunnel::ports::{HelperFailure, InPlace, News};
use citadel_sdk::vpn::citadel_vpn::Plan;
use citadel_vpn_helper_client::wire::Workspace;
use futures::channel::mpsc::UnboundedSender;
use std::net::IpAddr;

/// How long the helper blocks for a workspace that is away.
const LIMIT: Duration = Duration::from_secs(600);

/// The helper says what is left in whole seconds.
fn whole_seconds_to(ends: Instant) -> Duration {
    let left = ends.duration_since(Instant::now());
    Duration::from_secs(left.as_secs_f64().ceil() as u64)
}

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Made {
    Apply {
        hold_limit_secs: u32,
        carriers: Vec<IpAddr>,
    },
    Hold(Workspace),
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
    /// When it ends a block by itself: its own clock, as the real one's.
    pub(super) ends: Option<Instant>,
    /// What it says by itself.
    pub(super) said: Option<News>,
    /// When the tunnel was turned on, each time.
    pub(super) turned_on: Vec<u64>,
    /// How often it was told that an end is known.
    pub(super) ends_heard: usize,
    /// The words it had of the agent being there.
    pub(super) heard: Vec<Workspace>,
}

impl Machine {
    fn apply(&mut self) {
        (self.ends, self.in_force) = (None, true);
    }

    fn told_of(&mut self, workspace: Workspace) -> InPlace {
        if !self.in_force {
            return InPlace::Nothing;
        }
        self.ends = match workspace {
            Workspace::There => None,
            Workspace::Away { for_secs } => {
                let left = LIMIT.saturating_sub(Duration::from_secs(for_secs.into()));
                let ends = Instant::now() + left;
                Some(self.ends.map_or(ends, |running| running.min(ends)))
            }
        };
        InPlace::Rules {
            left: self.ends.map(whole_seconds_to),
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
    fn apply(
        &mut self,
        _: &Plan,
        carriers: Vec<IpAddr>,
        hold_limit_secs: u32,
    ) -> Result<Device, HelperFailure> {
        self.made(Made::Apply {
            hold_limit_secs,
            carriers,
        })?
        .apply();
        let ((source, sink), far) = pair();
        let _ = self.devices.unbounded_send(far);
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(()),
        })
    }
    fn hold(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        Ok(self.made(Made::Hold(workspace))?.told_of(workspace))
    }
    fn alive(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        let mut machine = self.machine.lock();
        if machine.down {
            return Err(HelperFailure::NotReached("nobody listens".into()));
        }
        machine.heard.push(workspace);
        Ok(machine.told_of(workspace))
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
        if machine.ends.is_some_and(|ends| ends <= Instant::now()) {
            (machine.ends, machine.in_force) = (None, false);
            return Some(News::Ended(1, Because::WorkspaceAway));
        }
        machine.said.take()
    }
}
