use std::time::Duration;

use citadel_io::tokio;
use citadel_types::proto::{PathClass, PathClasses};
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::exchange;
use crate::proto::peer::p2p_path::P2pPathCell;

/// Two ends of a pair, each holding the route through volunteer 2, exchanging wants.
async fn pair() -> (P2pPathCell, P2pPathCell) {
    let (ea, eb) = create_streams_with_addrs().await;
    let (a, b) = (P2pPathCell::server_relayed(), P2pPathCell::server_relayed());
    for cell in [&a, &b] {
        let _ = cell
            .volunteer_slot()
            .held(2, PathClasses::of(&[PathClass::Msg]));
    }
    let (ca, cb) = (a.clone(), b.clone());
    drop(tokio::task::spawn_local(
        async move { exchange(&ea, &ca).await },
    ));
    drop(tokio::task::spawn_local(
        async move { exchange(&eb, &cb).await },
    ));
    (a, b)
}

async fn until(what: impl Fn() -> bool) {
    tokio::time::timeout(Duration::from_secs(10), async {
        while !what() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("in time")
}

#[tokio::test]
async fn a_pin_on_one_end_waits_for_the_peer_and_runs_the_stage_once_it_agrees() {
    tokio::task::LocalSet::new()
        .run_until(async {
            let (a, b) = pair().await;
            a.volunteer_slot().want(true);
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert!(
                a.volunteer_slot().waiting_for_peer(),
                "the peer has not agreed"
            );
            assert!(!a.volunteer_slot().takes_stage());
            b.volunteer_slot().want(true);
            until(|| a.volunteer_slot().takes_stage() && b.volunteer_slot().takes_stage()).await;
            assert!(!a.volunteer_slot().waiting_for_peer());
            b.volunteer_slot().want(false);
            until(|| a.volunteer_slot().waiting_for_peer()).await;
        })
        .await
}

#[tokio::test]
async fn a_peer_wanting_a_route_through_another_volunteer_is_no_agreement() {
    tokio::task::LocalSet::new()
        .run_until(async {
            let (a, b) = pair().await;
            let _ = b
                .volunteer_slot()
                .held(5, PathClasses::of(&[PathClass::Msg]));
            b.volunteer_slot().want(true);
            a.volunteer_slot().want(true);
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert!(a.volunteer_slot().waiting_for_peer());
        })
        .await
}
