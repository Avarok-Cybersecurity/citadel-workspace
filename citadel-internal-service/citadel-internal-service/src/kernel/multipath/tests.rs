//! The adapters, over in-process channels standing in for the SDK's halves.
//!
//! The SDK channel types need a live session to construct, so the generic
//! `ChannelLink` is tested over a futures channel (a real ordered byte
//! channel, not a mock), and the SDK-specific parts are the pure health
//! mapping and the thin impls the compiler checks.

use super::*;
use citadel_multipath::messenger::Clock;
use citadel_multipath::{conformance, Frame, FrameLink, Instant, LinkError, LinkHealth};
use citadel_sdk::prelude::{P2pPath, P2pPathStatus};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use std::cell::Cell;
use std::rc::Rc;

impl FrameSender for UnboundedSender<Vec<u8>> {
    async fn send_bytes(&mut self, bytes: Vec<u8>) -> Result<(), String> {
        self.unbounded_send(bytes).map_err(|e| e.to_string())
    }
}

#[derive(Clone)]
pub(super) struct Health(pub(super) Rc<Cell<LinkHealth>>);

impl HealthProbe for Health {
    fn health(&self) -> LinkHealth {
        self.0.get()
    }
}

pub(super) type Link = ChannelLink<UnboundedSender<Vec<u8>>, UnboundedReceiver<Vec<u8>>, Health>;

pub(super) fn linked() -> (Link, Link, Health) {
    let (a_tx, b_rx) = unbounded();
    let (b_tx, a_rx) = unbounded();
    let health = Health(Rc::new(Cell::new(LinkHealth::Up { rtt_ms: 0 })));
    (
        ChannelLink::new(a_tx, a_rx, health.clone()),
        ChannelLink::new(b_tx, b_rx, health.clone()),
        health,
    )
}

#[tokio::test]
async fn a_channel_link_passes_the_transport_conformance_suite() {
    let (mut a, mut b, _) = linked();
    conformance::full_suite(&mut a, &mut b).await;
}

#[tokio::test]
async fn a_closed_stream_is_reported_down() {
    let (a, mut b, _) = linked();
    drop(a);
    let err = b.recv().await.expect_err("the stream ended");
    assert!(err.is_down());
}

#[tokio::test]
async fn nothing_is_handed_to_a_link_that_reports_down() {
    let (mut a, mut b, health) = linked();
    health.0.set(LinkHealth::Down { since: Instant(5) });
    assert_eq!(a.send(Frame(vec![1])).await, Err(ChannelError::Closed));
    health.0.set(LinkHealth::Up { rtt_ms: 0 });
    a.send(Frame(vec![2])).await.expect("up again");
    assert_eq!(
        b.recv().await,
        Ok(Frame(vec![2])),
        "the refused frame never entered the channel"
    );
}

fn status(path: P2pPath, closed: bool) -> P2pPathStatus {
    P2pPathStatus {
        path,
        relayed_both: false,
        upgrading: false,
        closed,
    }
}

#[test]
fn a_peer_channel_is_up_on_every_route_until_it_closes() {
    for path in [P2pPath::Direct, P2pPath::Turn, P2pPath::ServerRelay] {
        assert_eq!(
            health_of(&status(path, false), Instant(1)),
            LinkHealth::Up { rtt_ms: 0 },
            "{path:?}"
        );
        assert_eq!(
            health_of(&status(path, true), Instant(1)),
            LinkHealth::Down { since: Instant(1) },
            "{path:?}"
        );
    }
}

#[derive(Clone)]
struct Ticking(Rc<Cell<u64>>);

impl Clock for Ticking {
    fn now(&self) -> Instant {
        self.0.set(self.0.get() + 1);
        Instant(self.0.get())
    }
}

#[test]
fn a_closed_peer_channel_stays_down_since_the_moment_it_was_first_seen_closed() {
    let (tx, rx) = tokio::sync::watch::channel(status(P2pPath::Direct, false));
    let probe = PathStatusProbe::new(rx, Ticking(Rc::new(Cell::new(0))));
    assert!(probe.health().is_up());
    tx.send(status(P2pPath::Direct, true)).unwrap();
    let first = probe.health();
    assert!(matches!(first, LinkHealth::Down { .. }));
    assert_eq!(
        probe.health(),
        first,
        "the down time does not move on every read"
    );
    tx.send(status(P2pPath::ServerRelay, false)).unwrap();
    assert!(probe.health().is_up());
}
