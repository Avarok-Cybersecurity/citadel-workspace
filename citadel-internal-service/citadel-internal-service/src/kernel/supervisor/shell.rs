//! The loop that joins the core to its ports. It holds no decisions: it turns what happens
//! into `Input`s, calls `Core::step`, and does what the commands say (`shell_effects`).

use super::core::Core;
use super::policy::SupervisorPolicy;
use super::ports::{Backlog, Clock, NetworkWatchSource, Paths, PeerDialer, Reporter, ServerLink};
use super::shell_watch::Watch;
use super::types::{Cid, DialOutcome, Input, LinkStatus, Millis, ProbeOutcome};
use crate::kernel::reconnect::instance::Instance;
use citadel_internal_service_types::P2pPathReport;
use futures::FutureExt;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::task::{AbortHandle, JoinSet};

pub(super) const LOG: &str = "citadel::supervisor";

/// What the agent's own code tells the supervisor. The time is stamped on arrival.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Signal {
    Link(LinkStatus),
    /// The connection the SDK names (if it does) came up.
    PeerUp(Cid, P2pPathReport, Option<Instance>),
    PeerPath(Cid, P2pPathReport),
    /// The connection the SDK names (if it does) ended.
    PeerLost(Cid, Option<Instance>),
    /// The connection the SDK names ended, and the agent is dialling the peer again itself;
    /// `Dialled` says how that went.
    PeerRedialling(Cid, Option<Instance>),
    /// A dial of the agent's own, begun with `PeerRedialling`, answered.
    Dialled(Cid, DialOutcome),
    /// The peer asked to connect or to register: it is there to be reached.
    PeerReachable(Cid),
    /// The user ended it on purpose; it is not redialled.
    PeerReleased(Cid),
    /// The agent's own connections go another way: each is made again.
    #[cfg(feature = "vpn")]
    WaysChanged,
    /// A window has `peer` open for `ttl`.
    Interest {
        peer: Cid,
        ttl: Duration,
    },
}

pub(crate) struct Ports {
    pub clock: Arc<dyn Clock>,
    pub link: Arc<dyn ServerLink>,
    pub dialer: Arc<dyn PeerDialer>,
    pub paths: Arc<dyn Paths>,
    pub backlog: Arc<dyn Backlog>,
    pub reporter: Arc<dyn Reporter>,
    pub network: Arc<dyn NetworkWatchSource>,
}

/// Answers from effects that were started earlier.
///
/// Each carries the time it came back, read when the effect finished rather than when the
/// loop got round to it, so a busy loop cannot make a probe look slower or a dial later.
pub(super) enum Done {
    Probe(Millis, ProbeOutcome),
    Dial(Millis, Cid, DialOutcome),
    ForceFailed(Millis),
    /// An upgrade for the `epoch`th connection to the peer found it gone.
    NoLink(Millis, Cid, u64),
    Backlog(HashMap<Cid, u32>),
}

pub(super) struct Shell {
    pub(super) core: Core,
    pub(super) policy: SupervisorPolicy,
    pub(super) ports: Ports,
    pub(super) effects: JoinSet<()>,
    pub(super) done: UnboundedSender<Done>,
    pub(super) probe: Option<AbortHandle>,
    /// Peers the last backlog read reported non-empty, so one that emptied is told so.
    pub(super) queued: Vec<Cid>,
    /// A refused path call is said once, not every time it is asked.
    pub(super) said_refused: Vec<&'static str>,
}

/// When a window's interest ends: as it asked, but never later than the ceiling allows, so a
/// window that has gone cannot pin a peer connected.
pub(super) fn interest_until(now: Millis, ttl: Duration, ceiling: Duration) -> Millis {
    now.after(ttl.min(ceiling))
}

/// Runs until `signals` closes or the session ends.
pub(crate) async fn run(
    core: Core,
    policy: SupervisorPolicy,
    ports: Ports,
    mut signals: UnboundedReceiver<Signal>,
) {
    let (done_tx, mut done_rx) = unbounded_channel();
    let mut next_backlog = ports.clock.now();
    let mut watch = Watch::open(ports.network.clone(), &policy, ports.clock.now());
    let mut shell = Shell::new(core, policy, ports, done_tx);
    loop {
        for event in watch.take_reports() {
            shell.ports.reporter.report(event);
        }
        let clock = shell.ports.clock.clone();
        let tick = match shell.core.next_wake() {
            Some(at) => clock.sleep_until(at).boxed(),
            None => futures::future::pending().boxed(),
        };
        let backlog_due = clock.sleep_until(next_backlog);
        let reopen = match watch.reopen_at() {
            Some(at) => clock.sleep_until(at).boxed(),
            None => futures::future::pending().boxed(),
        };
        let inputs = tokio::select! {
            signal = signals.recv() => match signal {
                Some(signal) => shell.signal(signal),
                None => return,
            },
            Some(done) = done_rx.recv() => shell.finished(done),
            change = watch.next_change() => match change {
                Some(change) => vec![Input::NetworkChanged { now: clock.now(), change }],
                None => {
                    watch.ended(clock.now());
                    Vec::new()
                }
            },
            () = reopen => watch.reopen(clock.now()),
            () = tick => vec![Input::Tick { now: clock.now() }],
            () = backlog_due => {
                next_backlog = clock.now().after(policy.backlog_poll);
                shell.read_backlog();
                Vec::new()
            }
        };
        for input in inputs {
            let ended = matches!(
                input,
                Input::ServerLink {
                    state: LinkStatus::Ended,
                    ..
                }
            );
            shell.apply(input);
            if ended {
                return;
            }
        }
    }
}

impl Shell {
    fn new(
        core: Core,
        policy: SupervisorPolicy,
        ports: Ports,
        done: UnboundedSender<Done>,
    ) -> Self {
        Self {
            core,
            policy,
            ports,
            effects: JoinSet::new(),
            done,
            probe: None,
            queued: Vec::new(),
            said_refused: Vec::new(),
        }
    }

    fn now(&self) -> Millis {
        self.ports.clock.now()
    }

    fn signal(&mut self, signal: Signal) -> Vec<Input> {
        let now = self.now();
        let input = match signal {
            Signal::Link(state) => {
                // A probe out for the old link says nothing about the new one.
                if let Some(probe) = self.probe.take() {
                    probe.abort();
                }
                Input::ServerLink { now, state }
            }
            Signal::PeerUp(peer, path, link) => Input::PeerUp {
                now,
                peer,
                path,
                link,
            },
            Signal::PeerPath(peer, path) => Input::PeerPath { now, peer, path },
            Signal::PeerLost(peer, link) => Input::PeerLost { now, peer, link },
            Signal::PeerRedialling(peer, link) => Input::PeerRedialling { now, peer, link },
            Signal::Dialled(peer, outcome) => Input::DialResult { now, peer, outcome },
            Signal::PeerReachable(peer) => Input::PeerReachable { now, peer },
            Signal::PeerReleased(peer) => Input::PeerReleased { now, peer },
            #[cfg(feature = "vpn")]
            Signal::WaysChanged => Input::NetworkChanged {
                now,
                change: super::types::NetworkChange::MaybeBack,
            },
            Signal::Interest { peer, ttl } => Input::Interest {
                peer,
                until: interest_until(now, ttl, self.policy.interest_ceiling),
            },
        };
        vec![input]
    }

    fn finished(&mut self, done: Done) -> Vec<Input> {
        match done {
            Done::Probe(now, outcome) => vec![Input::ServerProbe { now, outcome }],
            Done::Dial(now, peer, outcome) => vec![Input::DialResult { now, peer, outcome }],
            Done::ForceFailed(now) => vec![Input::ForceFailed { now }],
            Done::NoLink(now, peer, epoch) => vec![Input::PeerNoLink { now, peer, epoch }],
            Done::Backlog(pending) => {
                let mut inputs: Vec<Input> = pending
                    .iter()
                    .map(|(&peer, &pending)| Input::Backlog { peer, pending })
                    .collect();
                inputs.extend(
                    self.queued
                        .iter()
                        .filter(|peer| !pending.contains_key(peer))
                        .map(|&peer| Input::Backlog { peer, pending: 0 }),
                );
                self.queued = pending.keys().copied().collect();
                inputs
            }
        }
    }
}
