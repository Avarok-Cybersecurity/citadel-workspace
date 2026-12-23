use super::*;
use citadel_internal_service_types::RelayReport;
use citadel_sdk::prelude::P2pPath;

fn status(path: P2pPath, upgrading: bool, closed: bool) -> P2pPathStatus {
    P2pPathStatus {
        path,
        relayed_both: false,
        upgrading,
        closed,
    }
}

#[test]
fn a_change_is_reported_with_its_session_and_peer() {
    let Some(InternalServiceResponse::PeerPathChangedNotification(n)) = notification(
        7,
        9,
        status(P2pPath::Direct, false, false),
        RouteFacts::default(),
    ) else {
        panic!("expected a PeerPathChangedNotification")
    };
    assert_eq!((n.cid, n.peer_cid), (7, 9));
    assert_eq!(n.path, P2pPathReport::Direct);
    assert!(!n.upgrading);
    assert_eq!(n.request_id, None);
    assert_eq!((n.relayed_both, n.relay, n.rtt_ms), (false, None, None));
}

fn turn_notification(relayed_both: bool, facts: RouteFacts) -> PeerPathChangedNotification {
    let mut on_turn = status(P2pPath::Turn, false, false);
    on_turn.relayed_both = relayed_both;
    match notification(7, 9, on_turn, facts) {
        Some(InternalServiceResponse::PeerPathChangedNotification(n)) => n,
        other => panic!("expected a PeerPathChangedNotification, got {other:?}"),
    }
}

fn named_relay() -> RouteFacts {
    RouteFacts {
        relay: Some(RelayReport {
            label: "Avarok relay 1".into(),
            region: Some("US East".into()),
        }),
        rtt_ms: Some(48),
        via: Some(11),
    }
}

/// Control: report `relayed_both: false` (as before) and the first assertion fails.
#[test]
fn a_turn_path_reports_relayed_both_its_relay_and_its_round_trip() {
    let n = turn_notification(true, named_relay());
    assert!(n.relayed_both);
    assert_eq!(n.relay, named_relay().relay);
    assert_eq!(n.rtt_ms, Some(48));
    assert!(!turn_notification(false, named_relay()).relayed_both);
}

/// The volunteer is named on a PeerRelay path only, where the app shows "Via Sam (volunteer)".
#[test]
fn the_volunteer_is_named_only_on_a_peer_relay_path() {
    let named = |path| match notification(7, 9, status(path, false, false), named_relay()) {
        Some(InternalServiceResponse::PeerPathChangedNotification(n)) => n.via,
        other => panic!("expected a PeerPathChangedNotification, got {other:?}"),
    };
    assert_eq!(named(P2pPath::PeerRelay), Some(11));
    for path in [P2pPath::Direct, P2pPath::Turn, P2pPath::ServerRelay] {
        assert_eq!(named(path), None, "{path:?}");
    }
}

#[test]
fn no_relay_is_named_off_turn() {
    let Some(InternalServiceResponse::PeerPathChangedNotification(n)) =
        notification(7, 9, status(P2pPath::Direct, false, false), named_relay())
    else {
        panic!("expected a PeerPathChangedNotification")
    };
    assert_eq!((n.relay, n.relayed_both, n.rtt_ms), (None, false, Some(48)));
}

#[test]
fn only_a_fall_back_from_a_p2p_route_asks_for_udp() {
    let relay = status(P2pPath::ServerRelay, true, false);
    let direct = status(P2pPath::Direct, false, false);
    assert!(lost_its_direct_route(direct, relay), "a fall-back");
    assert!(!lost_its_direct_route(relay, direct), "the first upgrade");
    assert!(!lost_its_direct_route(relay, relay), "still on the relay");
    let closed = status(P2pPath::ServerRelay, false, true);
    assert!(
        !lost_its_direct_route(direct, closed),
        "the connection ended"
    );
}

/// Control: drop the `closed()` call at the end of `follow` and both fail.
#[tokio::test]
async fn a_path_that_closes_ends_its_connection_once() {
    let (tx, rx) = watch::channel(status(P2pPath::Direct, false, false));
    let ended = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let changes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let (e, c) = (ended.clone(), changes.clone());
    let task = tokio::spawn(follow(
        rx,
        move |_, _| {
            c.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        },
        move || {
            e.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        },
    ));
    tx.send(status(P2pPath::ServerRelay, true, false)).unwrap();
    while changes.load(std::sync::atomic::Ordering::SeqCst) == 0 {
        tokio::task::yield_now().await;
    }
    tx.send(status(P2pPath::ServerRelay, false, true)).unwrap();
    task.await.unwrap();
    assert_eq!(
        changes.load(std::sync::atomic::Ordering::SeqCst),
        1,
        "the change before"
    );
    assert_eq!(
        ended.load(std::sync::atomic::Ordering::SeqCst),
        1,
        "ended once"
    );
    drop(tx);
}

#[tokio::test]
async fn a_path_whose_cell_is_gone_ends_its_connection() {
    let (tx, rx) = watch::channel(status(P2pPath::Direct, false, false));
    let ended = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let e = ended.clone();
    drop(tx);
    follow(
        rx,
        |_, _| {},
        move || e.store(true, std::sync::atomic::Ordering::SeqCst),
    )
    .await;
    assert!(ended.load(std::sync::atomic::Ordering::SeqCst));
}

#[test]
fn a_closed_connection_reports_nothing() {
    assert!(notification(
        7,
        9,
        status(P2pPath::ServerRelay, false, true),
        RouteFacts::default()
    )
    .is_none());
}
