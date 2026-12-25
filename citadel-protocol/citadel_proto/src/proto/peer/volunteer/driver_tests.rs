//! Three drivers joined by in-memory links, on paused time.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::sync::{mpsc, watch};
use citadel_io::tokio::time::Instant;
use citadel_io::Mutex;
use citadel_types::proto::volunteer::{
    Leg, LegState, NodeSettings, PeerDirectory, PeerRelayUse, RelayScope, VolunteerEvent,
    VolunteerNode, VolunteerRelayConfig, WireAnswer,
};
use citadel_types::proto::{PathClass, PathClasses};

use super::driver::{ControlSink, Driver, DriverInput, VolunteerReport};
use super::facts::KnownPeers;

const A: u64 = 1;
const B: u64 = 2;
const C: u64 = 3;

struct NoLeg;

impl Leg for NoLeg {
    fn backlog(&self) -> (usize, usize) {
        (0, 1)
    }
    fn send(&self, _: Bytes) -> bool {
        false
    }
}

/// Every peer direct and at the gate: a fixture of what the node knows, not of I/O.
struct Dir;

impl KnownPeers for Dir {
    fn known(&self) -> Vec<u64> {
        Vec::new()
    }
}

impl PeerDirectory for Dir {
    fn at_gate(&self, _: u64) -> bool {
        true
    }
    fn at_vpn_tag(&self, _: u64) -> bool {
        true
    }
    fn leg(&self, _: u64) -> LegState {
        LegState::Direct
    }
    fn leg_datagram(&self, _: u64) -> Option<usize> {
        Some(1252)
    }
    fn rtt(&self, _: u64) -> Option<Duration> {
        Some(Duration::from_millis(15))
    }
    fn in_scope(&self, _: u64, _: &RelayScope) -> bool {
        true
    }
    fn live(&self, _: u64) -> bool {
        true
    }
}

type Inputs = Arc<Mutex<HashMap<u64, mpsc::UnboundedSender<DriverInput>>>>;

/// Delivers a frame to the addressed driver as if it arrived on the pair's endpoint.
struct Links {
    me: u64,
    inputs: Inputs,
}

impl ControlSink for Links {
    fn send(&self, to: u64, frame: Vec<u8>) {
        if let Some(tx) = self.inputs.lock().get(&to) {
            let _ = tx.send(DriverInput::Inbound {
                from: self.me,
                frame,
            });
        }
    }
}

fn settings(volunteer: bool) -> NodeSettings {
    NodeSettings {
        volunteer: match volunteer {
            true => VolunteerRelayConfig::CONSERVATIVE,
            false => VolunteerRelayConfig::DISABLED,
        },
        use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
        relay_only: false,
    }
}

struct Net {
    inputs: Inputs,
    reports: HashMap<u64, mpsc::UnboundedReceiver<VolunteerReport>>,
}

fn net(b_volunteers: bool) -> Net {
    let inputs: Inputs = Arc::default();
    let mut reports = HashMap::new();
    let epoch = Instant::now();
    for (id, volunteer) in [(A, false), (B, b_volunteers), (C, false)] {
        let (tx, rx) = mpsc::unbounded_channel();
        let (rtx, rrx) = mpsc::unbounded_channel();
        inputs.lock().insert(id, tx);
        reports.insert(id, rrx);
        let node: VolunteerNode<NoLeg> = VolunteerNode::new(settings(volunteer), Duration::ZERO);
        let driver = Driver {
            node: Arc::new(Mutex::new(node)),
            sink: Links {
                me: id,
                inputs: inputs.clone(),
            },
            dir: Dir,
            reports: rtx,
            vpn_words: watch::Sender::new(0),
            epoch,
        };
        drop(tokio::spawn(driver.run(rx)));
    }
    Net { inputs, reports }
}

impl Net {
    fn input(&self, to: u64, input: DriverInput) {
        self.inputs.lock()[&to].send(input).unwrap();
    }

    fn attempt(&self) {
        let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
        self.input(
            A,
            DriverInput::Attempt {
                target: C,
                forwarder: B,
                classes,
                est_kbps: 100,
            },
        );
    }

    async fn next(&mut self, at: u64) -> VolunteerReport {
        self.reports.get_mut(&at).unwrap().recv().await.unwrap()
    }
}

#[tokio::test(start_paused = true)]
async fn a_tunnel_comes_up_across_three_drivers() {
    let mut n = net(true);
    n.attempt();
    let VolunteerReport::Ready(ready) = n.next(A).await else {
        panic!()
    };
    assert_eq!((ready.forwarder, ready.target, ready.mtu), (B, C, 1247));
    let VolunteerReport::Accepted(acc) = n.next(C).await else {
        panic!()
    };
    assert_eq!((acc.forwarder, acc.requester), (B, A));
    assert!(matches!(
        n.next(B).await,
        VolunteerReport::Event(VolunteerEvent::TunnelOpened { .. })
    ));
}

#[tokio::test(start_paused = true)]
async fn a_refusal_reaches_the_requester_only_after_the_jittered_delay() {
    let mut n = net(false);
    let started = Instant::now();
    n.attempt();
    assert!(matches!(
        n.next(B).await,
        VolunteerReport::Event(VolunteerEvent::Refused { .. })
    ));
    assert_eq!(n.next(A).await, VolunteerReport::Failed { target: C });
    let waited = started.elapsed();
    assert!(waited >= WireAnswer::MIN_DELAY, "answered after {waited:?}");
    assert!(
        waited <= WireAnswer::MAX_DELAY + Duration::from_millis(5),
        "{waited:?}"
    );
}

#[tokio::test(start_paused = true)]
async fn an_unreadable_frame_is_dropped_and_the_driver_carries_on() {
    let mut n = net(true);
    n.input(
        B,
        DriverInput::Inbound {
            from: A,
            frame: vec![0xFF; 9],
        },
    );
    n.attempt();
    assert!(matches!(n.next(A).await, VolunteerReport::Ready(_)));
}

#[tokio::test(start_paused = true)]
async fn turning_volunteering_off_reports_every_tunnel_closed() {
    let mut n = net(true);
    n.attempt();
    assert!(matches!(
        n.next(B).await,
        VolunteerReport::Event(VolunteerEvent::TunnelOpened { .. })
    ));
    n.input(B, DriverInput::Settings(settings(false)));
    assert!(matches!(
        n.next(B).await,
        VolunteerReport::Event(VolunteerEvent::TunnelClosed(_))
    ));
}
