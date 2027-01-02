use super::*;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::vpn_route_fixtures::{attach_turn, gates, on_turn, want_on};
use citadel_io::tokio;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::{PathKind, RelayClass};
use std::sync::Arc;
use std::time::Duration;

#[test]
fn a_want_holds_until_its_last_guard_drops() {
    let cell = on_turn(Some(RelayClass::ThirdParty), gates(true));
    let wants = || cell.move_slot().vpn_wants().wanted();
    assert!(!wants(), "nothing wants VPN on a fresh connection");
    let first = want_on(&cell);
    let second = want_on(&cell);
    assert!(wants());
    drop(first);
    assert!(wants(), "another tunnel still wants it");
    drop(second);
    assert!(!wants());
}

/// Control: bump no attach epoch (`PathQuality::attach_carried`) and the wait is never woken.
#[tokio::test]
async fn carried_returns_once_the_route_is_made_again_on_our_relay() {
    let cell = on_turn(Some(RelayClass::ThirdParty), gates(true));
    let mut want = want_on(&cell);
    let not_ours = VpnPathRefusal::RelayNotOurs {
        path: PathKind::Turn,
    };
    assert_eq!(want.refusal(), Some(not_ours));
    let short = Duration::from_millis(50);
    {
        // One wait across the move: it must be woken by the move, not find it done.
        let mut carried = std::pin::pin!(want.carried());
        assert!(
            tokio::time::timeout(short, &mut carried).await.is_err(),
            "still on Cloudflare's relay"
        );
        attach_turn(&cell, Some(RelayClass::Ours));
        tokio::time::timeout(Duration::from_secs(5), carried)
            .await
            .expect("carried once the route is ours");
    }
    assert_eq!(want.refusal(), None);
}

#[tokio::test]
async fn a_closed_rule_is_not_carried_by_a_move_onto_our_relay() {
    let cell = on_turn(Some(RelayClass::ThirdParty), gates(false));
    let mut want = want_on(&cell);
    attach_turn(&cell, Some(RelayClass::Ours));
    let closed = VpnPathRefusal::RelayNotAllowed {
        path: PathKind::Turn,
    };
    assert_eq!(want.refusal(), Some(closed));
    assert!(
        tokio::time::timeout(Duration::from_millis(50), want.carried())
            .await
            .is_err()
    );
}

#[test]
fn a_want_read_through_newer_ends_keeps_wanting() {
    let cell = on_turn(Some(RelayClass::Ours), gates(true));
    let refused = VpnPathRefusal::RelayNotOurs {
        path: PathKind::Turn,
    };
    let want = want_on(&cell).reading(Arc::new(move || Some(refused)));
    assert_eq!(want.refusal(), Some(refused), "read through the new reader");
    assert!(cell.move_slot().vpn_wants().wanted());
    drop(want);
    assert!(!cell.move_slot().vpn_wants().wanted());
}

#[test]
fn a_want_on_a_connection_without_a_path_reads_only() {
    let want = VpnWant::new(None, Arc::new(|| None));
    assert_eq!(want.refusal(), None);
}

/// Control: keep the first connection's changes in `carried` and the wait is never woken.
#[tokio::test]
async fn a_moved_want_counts_and_waits_on_the_newer_connection() {
    let (first, second) = (
        on_turn(Some(RelayClass::Ours), gates(true)),
        P2pPathCell::server_relayed(),
    );
    second.set_gates(gates(true));
    let wants = |cell: &P2pPathCell| cell.move_slot().vpn_wants().wanted();
    let read = second.clone();
    let mut want = want_on(&first).reading(Arc::new(move || read.vpn_refusal()));
    let mover = want.mover();
    let waited = tokio::spawn(async move {
        want.carried().await;
        want
    });
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(mover.move_to(want_on(&second)));
    assert_eq!((wants(&first), wants(&second)), (false, true));
    tokio::time::sleep(Duration::from_millis(50)).await;
    attach_turn(&second, Some(RelayClass::Ours));
    let within = tokio::time::timeout(Duration::from_secs(2), waited).await;
    let want = within.expect("woken by the newer connection").unwrap();
    assert!(mover.is_held());
    drop(want);
    assert!(!mover.is_held());
    assert!(!wants(&second));
    assert!(!mover.move_to(want_on(&second)), "nobody holds it");
    assert!(!wants(&second));
}
