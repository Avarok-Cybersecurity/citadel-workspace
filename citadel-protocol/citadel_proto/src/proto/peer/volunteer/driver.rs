//! Runs one node's [`VolunteerNode`] against its live links: decodes what peers send, draws the
//! nonces and the jitter, holds delayed sends until they are due, ticks the timeouts, and reports
//! what happened. The I/O edge of the control plane; every decision is the node's.

use std::sync::Arc;
use std::time::Duration;

use citadel_io::time::{sleep_until, Instant};
use citadel_io::tokio::sync::mpsc;
use citadel_io::{Mutex, Rng};
use citadel_types::proto::volunteer::{
    AcceptedTunnel, AttemptRefusal, Leg, NodeSettings, NodeStep, ReadyTunnel, TunnelWish,
    VolunteerEvent, VolunteerNode,
};
use citadel_types::proto::PathClasses;

use super::delayed::DelayedSends;
use super::facts::KnownPeers;
use super::wire;
use super::LOG_TARGET;

/// How often timeouts and idle tunnels are checked when nothing else wakes the driver.
pub(crate) const TICK: Duration = Duration::from_secs(1);

/// Sends one encoded control frame to a peer on the pair's coordination endpoint.
pub(crate) trait ControlSink: Send + Sync {
    fn send(&self, to: u64, frame: Vec<u8>);
}

/// What the node's kernel is told.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VolunteerReport {
    Event(VolunteerEvent),
    /// This node, as the target, accepted a tunnel.
    Accepted(AcceptedTunnel),
    /// A volunteer reported this node's tunnel ready.
    Ready(ReadyTunnel),
    /// This node's attempt towards `target` came back unavailable or timed out.
    Failed {
        target: u64,
    },
    /// An attempt this node asked for was not started.
    NotStarted {
        target: u64,
        reason: AttemptRefusal,
    },
}

pub(crate) enum DriverInput {
    Inbound {
        from: u64,
        frame: Vec<u8>,
    },
    /// Asked for by a pair's path explorer (`link::p2p::volunteer_route_keep`).
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's links join in VR4")
    )]
    Attempt {
        target: u64,
        forwarder: u64,
        classes: PathClasses,
        est_kbps: u32,
    },
    Settings(NodeSettings),
    /// A pair's facts changed or it went away: tunnels over a leg no longer usable close.
    LegsChanged,
}

pub(crate) struct Driver<L: Leg, S: ControlSink, D: KnownPeers> {
    pub(crate) node: Arc<Mutex<VolunteerNode<L>>>,
    pub(crate) sink: S,
    pub(crate) dir: D,
    pub(crate) reports: mpsc::UnboundedSender<VolunteerReport>,
    pub(crate) epoch: Instant,
}

impl<L: Leg, S: ControlSink, D: KnownPeers> Driver<L, S, D> {
    /// Runs until every input sender is gone.
    pub(crate) async fn run(self, mut inputs: mpsc::UnboundedReceiver<DriverInput>) {
        let mut delayed = DelayedSends::default();
        loop {
            let next_tick = self.now() + TICK;
            let wake = delayed
                .next_due()
                .map_or(next_tick, |due| due.min(next_tick));
            citadel_io::tokio::select! {
                input = inputs.recv() => match input {
                    Some(input) => self.handle(input, &mut delayed),
                    None => return,
                },
                _ = sleep_until(self.epoch + wake) => {
                    let step = self.tick();
                    self.deliver(step, &mut delayed);
                }
            }
            for due in delayed.due(self.now()) {
                self.sink.send(due.to, wire::encode(due.msg));
            }
        }
    }

    /// Timeouts and expiry, and the advert due to each direct peer (paced by the node).
    fn tick(&self) -> NodeStep {
        let now = self.now();
        let mut node = self.node.lock();
        let mut step = node.tick(&self.dir, entropy(), now);
        let adverts = self.dir.known().into_iter();
        step.out
            .extend(adverts.filter_map(|peer| node.advert_for(&self.dir, peer, now)));
        step
    }

    fn handle(&self, input: DriverInput, delayed: &mut DelayedSends) {
        let now = self.now();
        let step = match input {
            DriverInput::Inbound { from, frame } => {
                let Some(msg) = wire::decode(&frame) else {
                    log::debug!(target: LOG_TARGET, "Dropped an unreadable volunteer control frame from {from}");
                    return;
                };
                self.node
                    .lock()
                    .on_message(&self.dir, from, msg, entropy(), now)
            }
            DriverInput::Attempt {
                target,
                forwarder,
                classes,
                est_kbps,
            } => {
                let mut nonce = [0u8; 32];
                citadel_io::thread_rng().fill(&mut nonce);
                let wish = TunnelWish {
                    target,
                    forwarder,
                    classes,
                    est_kbps,
                    nonce,
                };
                match self.node.lock().attempt(&self.dir, wish, now) {
                    Ok(step) => step,
                    Err(reason) => {
                        log::debug!(target: LOG_TARGET, "No attempt towards {target} via {forwarder}: {reason:?}");
                        let _ = self
                            .reports
                            .send(VolunteerReport::NotStarted { target, reason });
                        return;
                    }
                }
            }
            DriverInput::LegsChanged => self.node.lock().on_legs_changed(&self.dir, now),
            DriverInput::Settings(settings) => {
                let closed = self.node.lock().set_settings(settings, now);
                NodeStep {
                    events: closed
                        .into_iter()
                        .map(VolunteerEvent::TunnelClosed)
                        .collect(),
                    ..NodeStep::default()
                }
            }
        };
        self.deliver(step, delayed);
    }

    fn deliver(&self, step: NodeStep, delayed: &mut DelayedSends) {
        for o in delayed.take(step.out, self.now()) {
            self.sink.send(o.to, wire::encode(o.msg));
        }
        let reports = step
            .events
            .into_iter()
            .map(VolunteerReport::Event)
            .chain(step.accepted.into_iter().map(VolunteerReport::Accepted))
            .chain(step.ready.into_iter().map(VolunteerReport::Ready))
            .chain(
                step.failed
                    .into_iter()
                    .map(|target| VolunteerReport::Failed { target }),
            );
        for r in reports {
            log::debug!(target: LOG_TARGET, "{r:?}");
            let _ = self.reports.send(r);
        }
    }

    fn now(&self) -> Duration {
        self.epoch.elapsed()
    }
}

fn entropy() -> u32 {
    citadel_io::thread_rng().gen()
}
