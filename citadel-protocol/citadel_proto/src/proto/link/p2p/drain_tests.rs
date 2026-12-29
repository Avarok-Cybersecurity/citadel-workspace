//! A TURN route is drained when its allocation's renewal starts failing, and only then.

use super::*;
use crate::proto::peer::p2p_path::P2pPath;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::p2p_path_quality::RouteQuality;
use citadel_io::tokio::sync::watch;
use citadel_wire::udp_traversal::turn_relay::RelayChoice;
use std::time::Duration;

fn on_turn(relay: &TurnRelayIdentity) -> P2pPathCell {
    let cell = P2pPathCell::server_relayed();
    let quality = RouteQuality {
        relay: RelayChoice {
            relay: Some(relay.clone()),
            samples: Vec::new(),
            owner: None,
        },
        rtt: None,
    };
    cell.set_attached(
        P2pRoute::Turn {
            relayed_both: false,
        },
        quality,
    );
    cell
}

async fn settle() {
    citadel_io::tokio::time::sleep(Duration::from_millis(50)).await;
}

/// `spawn!` is a local spawn in this build.
async fn local(test: impl std::future::Future<Output = ()>) {
    citadel_io::tokio::task::LocalSet::new()
        .run_until(test)
        .await
}

#[citadel_io::tokio::test]
async fn a_route_is_drained_once_its_allocation_is_going_away() {
    local(drained_once_going_away()).await
}

async fn drained_once_going_away() {
    let relay = TurnRelayIdentity::new("workspace relay", None).unwrap();
    let cell = on_turn(&relay);
    let (renewal, watched) = watch::channel(false);
    drain_when_going_away(cell.clone(), relay, watched);
    settle().await;
    // The control: renewals that succeed drain nothing.
    renewal.send_replace(false);
    settle().await;
    assert_eq!(cell.move_slot().draining(P2pPath::Turn), None);
    renewal.send_replace(true);
    settle().await;
    assert_eq!(
        cell.move_slot().draining(P2pPath::Turn),
        Some(DrainReason::RelayShuttingDown)
    );
}

#[citadel_io::tokio::test]
async fn an_allocation_that_ends_drains_nothing() {
    local(ended_drains_nothing()).await
}

async fn ended_drains_nothing() {
    let relay = TurnRelayIdentity::new("workspace relay", None).unwrap();
    let cell = on_turn(&relay);
    let (renewal, watched) = watch::channel(false);
    drain_when_going_away(cell.clone(), relay, watched);
    drop(renewal);
    settle().await;
    assert_eq!(cell.move_slot().draining(P2pPath::Turn), None);
}
